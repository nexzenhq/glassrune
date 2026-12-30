// App-level macOS integrations Electrobun 2.0.7 doesn't expose, loaded from
// Bun via bun:ffi (src/bun/app-integration.ts):
//
//   - Dock menu with recent workspaces (Writer's dock_menu.rs: an
//     `applicationDockMenu:` selector added to the existing app delegate)
//   - Finder drops of folders / files onto the window (Tauri's native
//     DragDrop event, which consumed file drops before the webview saw them)
//   - System font families for the Typography selects (Writer's fonts.rs)
//
// Callbacks into Bun are JSCallbacks created `threadsafe`, so calling them
// from the main thread just queues work on the Bun thread. That makes them
// asynchronous: every string handed over is a strdup'd copy that Bun frees
// with glassrune_free after reading it.

#import <Cocoa/Cocoa.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>

static void onMain(dispatch_block_t block) {
  if ([NSThread isMainThread]) {
    block();
  } else {
    dispatch_sync(dispatch_get_main_queue(), block);
  }
}

static char *copyCString(NSString *value) {
  const char *utf8 = value.UTF8String ?: "";
  return strdup(utf8);
}

void glassrune_free(void *ptr) { free(ptr); }

// -- Fonts --

/// Newline-separated family names (caller frees with glassrune_free).
/// Sorting, dedupe and hidden-family filtering happen in Bun.
char *glassrune_font_families(void) {
  __block NSString *joined = @"";
  onMain(^{
    NSArray<NSString *> *families = NSFontManager.sharedFontManager.availableFontFamilies;
    joined = [families componentsJoinedByString:@"\n"];
  });
  return copyCString(joined);
}

// -- Dock menu --

typedef void (*DockMenuCallback)(char *path);

static DockMenuCallback gDockCallback = NULL;
static NSArray<NSDictionary<NSString *, NSString *> *> *gDockItems = nil;

@interface GlassruneDockTarget : NSObject
- (void)openRecentWorkspace:(NSMenuItem *)sender;
@end

@implementation GlassruneDockTarget
- (void)openRecentWorkspace:(NSMenuItem *)sender {
  NSString *path = sender.representedObject;
  if (gDockCallback && [path isKindOfClass:NSString.class]) gDockCallback(copyCString(path));
}
@end

static GlassruneDockTarget *gDockTarget = nil;

static NSMenu *glassruneApplicationDockMenu(id self, SEL _cmd, NSApplication *sender) {
  NSArray *items = gDockItems;
  if (items.count == 0) return nil;
  NSMenu *menu = [NSMenu new];
  for (NSDictionary<NSString *, NSString *> *entry in items) {
    NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:entry[@"title"]
                                                  action:@selector(openRecentWorkspace:)
                                           keyEquivalent:@""];
    item.target = gDockTarget;
    item.representedObject = entry[@"path"];
    item.toolTip = entry[@"path"];
    [menu addItem:item];
  }
  return menu;
}

/// Add `applicationDockMenu:` to the app delegate's class. Returns false when
/// there is no delegate yet or the delegate already answers the selector.
bool glassrune_dock_menu_install(DockMenuCallback callback) {
  __block bool ok = false;
  onMain(^{
    gDockCallback = callback;
    if (!gDockTarget) gDockTarget = [GlassruneDockTarget new];
    id delegate = NSApp.delegate;
    if (!delegate) return;
    Class cls = object_getClass(delegate);
    ok = class_addMethod(cls, @selector(applicationDockMenu:),
                         (IMP)glassruneApplicationDockMenu, "@@:@");
    if (!ok && class_getInstanceMethod(cls, @selector(applicationDockMenu:)) != NULL) {
      // Already installed (e.g. a second call): replacing keeps one source.
      class_replaceMethod(cls, @selector(applicationDockMenu:),
                          (IMP)glassruneApplicationDockMenu, "@@:@");
      ok = true;
    }
  });
  return ok;
}

/// `titles` and `paths` are newline-separated and parallel.
void glassrune_dock_menu_set_items(const char *titles, const char *paths) {
  NSArray<NSString *> *t = [@(titles ?: "") componentsSeparatedByString:@"\n"];
  NSArray<NSString *> *p = [@(paths ?: "") componentsSeparatedByString:@"\n"];
  NSMutableArray *items = [NSMutableArray array];
  for (NSUInteger i = 0; i < MIN(t.count, p.count); i++) {
    if (p[i].length == 0) continue;
    [items addObject:@{@"title" : t[i], @"path" : p[i]}];
  }
  NSArray *snapshot = [items copy];
  onMain(^{
    gDockItems = snapshot;
  });
}

// -- File drops --

typedef void (*DropCallback)(void *window, char *paths);

static DropCallback gDropCallback = NULL;
static NSMutableDictionary<NSString *, NSValue *> *gOriginalImps = nil;

// In site_views.m.
extern bool glassrune_page_takes_images(id page);

/// Images, and shape libraries for a board.
static BOOL isForBoard(NSURL *url) {
  if ([url.pathExtension.lowercaseString isEqualToString:@"excalidrawlib"]) return YES;
  UTType *type = [UTType typeWithFilenameExtension:url.pathExtension];
  return [type conformsToType:UTTypeImage];
}

/// The dropped files the app opens. Empty when the page takes the drop itself:
/// text, or images and shape libraries onto a board.
static NSArray<NSURL *> *droppedFileURLs(id page, id<NSDraggingInfo> info) {
  NSArray<NSURL *> *urls = [info.draggingPasteboard
      readObjectsForClasses:@[ NSURL.class ]
                    options:@{NSPasteboardURLReadingFileURLsOnlyKey : @YES}];
  if (!glassrune_page_takes_images(page)) return urls;
  for (NSURL *url in urls) {
    if (!isForBoard(url)) return urls;
  }
  return @[];
}

static IMP originalImp(id self, SEL sel) {
  for (Class cls = object_getClass(self); cls; cls = class_getSuperclass(cls)) {
    NSString *key = [NSString stringWithFormat:@"%s|%s", class_getName(cls), sel_getName(sel)];
    NSValue *value = gOriginalImps[key];
    if (value) return (IMP)value.pointerValue;
  }
  return NULL;
}

static NSDragOperation glassruneDraggingEntered(id self, SEL sel, id<NSDraggingInfo> info) {
  if (droppedFileURLs(self, info).count > 0) return NSDragOperationCopy;
  IMP orig = originalImp(self, sel);
  return orig ? ((NSDragOperation(*)(id, SEL, id))orig)(self, sel, info) : NSDragOperationNone;
}

static BOOL glassrunePrepareForDrag(id self, SEL sel, id<NSDraggingInfo> info) {
  if (droppedFileURLs(self, info).count > 0) return YES;
  IMP orig = originalImp(self, sel);
  return orig ? ((BOOL(*)(id, SEL, id))orig)(self, sel, info) : NO;
}

static BOOL glassrunePerformDrag(id self, SEL sel, id<NSDraggingInfo> info) {
  NSArray<NSURL *> *urls = droppedFileURLs(self, info);
  if (urls.count > 0) {
    NSMutableArray<NSString *> *paths = [NSMutableArray array];
    for (NSURL *url in urls) {
      if (url.path) [paths addObject:url.path];
    }
    NSWindow *window = [(NSView *)self window];
    if (gDropCallback && window) {
      // JSON keeps every path intact (macOS filenames may contain newlines).
      NSData *json = [NSJSONSerialization dataWithJSONObject:paths options:0 error:nil];
      NSString *payload = json ? [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding] : @"[]";
      gDropCallback((__bridge void *)window, copyCString(payload));
    }
    return YES;
  }
  IMP orig = originalImp(self, sel);
  return orig ? ((BOOL(*)(id, SEL, id))orig)(self, sel, info) : NO;
}

static void swizzle(Class cls, SEL sel, IMP replacement) {
  NSString *key = [NSString stringWithFormat:@"%s|%s", class_getName(cls), sel_getName(sel)];
  if (gOriginalImps[key]) return;
  Method method = class_getInstanceMethod(cls, sel);
  if (!method) return;
  const char *types = method_getTypeEncoding(method);
  IMP inherited = method_getImplementation(method);
  // Give `cls` its own entry first so the swap never touches a superclass.
  if (!class_addMethod(cls, sel, replacement, types)) {
    inherited = method_setImplementation(class_getInstanceMethod(cls, sel), replacement);
  }
  gOriginalImps[key] = [NSValue valueWithPointer:(void *)inherited];
}

static WKWebView *findWebView(NSView *view) {
  if ([view isKindOfClass:WKWebView.class]) return (WKWebView *)view;
  for (NSView *subview in view.subviews) {
    WKWebView *found = findWebView(subview);
    if (found) return found;
  }
  return nil;
}

/// Route Finder file drops on `windowPtr`'s webview to `callback` (window,
/// JSON array of paths) instead of letting WebKit navigate to them.
/// Returns false when the window has no webview yet.
bool glassrune_install_drop_handler(void *windowPtr, DropCallback callback) {
  __block bool ok = false;
  onMain(^{
    gDropCallback = callback;
    if (!gOriginalImps) gOriginalImps = [NSMutableDictionary dictionary];
    NSWindow *window = (__bridge NSWindow *)windowPtr;
    WKWebView *webView = findWebView(window.contentView);
    if (!webView) return;
    Class cls = object_getClass(webView);
    swizzle(cls, @selector(draggingEntered:), (IMP)glassruneDraggingEntered);
    swizzle(cls, @selector(draggingUpdated:), (IMP)glassruneDraggingEntered);
    swizzle(cls, @selector(prepareForDragOperation:), (IMP)glassrunePrepareForDrag);
    swizzle(cls, @selector(performDragOperation:), (IMP)glassrunePerformDrag);
    ok = true;
  });
  return ok;
}
