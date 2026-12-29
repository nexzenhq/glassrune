// Live sites on a canvas board: WKWebViews behind the transparent app page.
// The page sends positions straight here (src/mainview/lib/site-views.ts)
// because a round trip through Bun is too slow to follow a pan.

#import <Cocoa/Cocoa.h>
#import <ImageIO/ImageIO.h>
#import <QuartzCore/QuartzCore.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>

static NSString *const kHandlerName = @"glassruneSites";
static NSString *const kDataStoreId = @"6E0B7F3C-52C4-4B8E-9C41-0E5B5A1D7A10";
static NSString *const kWorldName = @"glassrune";
static NSString *const kPostScript =
    @"addEventListener('message',({data})=>{const m=data?.['twttr.embed'];"
     "if(m?.method==='twttr.private.resize')"
     "webkit.messageHandlers.height.postMessage(Number(m.params?.[0]?.height)||0)})";
static NSString *const kVideoScript =
    @"for(const e of['play','pause','ended'])"
     "addEventListener(e,({target})=>{if(target instanceof HTMLMediaElement)"
     "webkit.messageHandlers.playing.postMessage(e==='play')},true)";
static NSString *const kToggleVideo =
    @"(()=>{const p=document.getElementById('movie_player');if(!p?.playVideo)return;"
     "[1,3].includes(p.getPlayerState())?p.pauseVideo():p.playVideo()})()";
static NSString *const kHideScrollbarsCSS =
    @"*{scrollbar-width:none!important}*::-webkit-scrollbar{display:none!important}";
static const CGFloat kMinScrollbarScale = 0.75;

// Lays the page out at (view size / scale) and draws it at `scale` without relayout.
@interface WKWebView (GlassrunePrivate)
- (void)_setLayoutMode:(NSUInteger)mode;
- (void)_setViewScale:(CGFloat)scale;
@end

@interface WKUserContentController (GlassrunePrivate)
- (void)_addUserStyleSheet:(id)styleSheet;
- (void)_removeUserStyleSheet:(id)styleSheet;
- (void)_removeAllUserStyleSheets;
@end

@interface NSObject (GlassruneUserStyleSheet)
- (instancetype)initWithSource:(NSString *)source forMainFrameOnly:(BOOL)forMainFrameOnly;
@end

static id hideScrollbarsSheet(void) {
  static id sheet;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    Class cls = NSClassFromString(@"_WKUserStyleSheet");
    if (cls && [cls instancesRespondToSelector:@selector(initWithSource:forMainFrameOnly:)]) {
      sheet = [[cls alloc] initWithSource:kHideScrollbarsCSS forMainFrameOnly:NO];
    }
  });
  return sheet;
}

static WKWebsiteDataStore *sharedDataStore(void) {
  static WKWebsiteDataStore *store;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    store = [WKWebsiteDataStore
        dataStoreForIdentifier:[[NSUUID alloc] initWithUUIDString:kDataStoreId]];
  });
  return store;
}

static WKUserScript *sharedScript(NSString *source) {
  return [[WKUserScript alloc] initWithSource:source
                                injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                             forMainFrameOnly:YES
                               inContentWorld:[WKContentWorld worldWithName:kWorldName]];
}

static NSRect rectFrom(NSDictionary *dict) {
  return NSMakeRect([dict[@"x"] doubleValue], [dict[@"y"] doubleValue],
                    [dict[@"width"] doubleValue], [dict[@"height"] doubleValue]);
}

static BOOL rectNear(NSRect a, NSRect b) {
  return fabs(a.origin.x - b.origin.x) < 0.25 && fabs(a.origin.y - b.origin.y) < 0.25 &&
         fabs(a.size.width - b.size.width) < 0.25 && fabs(a.size.height - b.size.height) < 0.25;
}

static BOOL isWebURL(NSURL *url) {
  NSString *scheme = url.scheme.lowercaseString;
  return [scheme isEqualToString:@"http"] || [scheme isEqualToString:@"https"];
}

@interface GlassruneSiteHost : NSView
@end
@implementation GlassruneSiteHost
- (BOOL)isFlipped { return YES; }
- (NSView *)hitTest:(NSPoint)point { return nil; }
@end

@class GlassruneSites;
static char kTakesImages;
bool glassrune_page_takes_images(id page) {
  return [objc_getAssociatedObject(page, &kTakesImages) boolValue];
}

@interface GlassruneSite
    : GlassruneSiteHost <WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler>
@property(nonatomic, copy) NSString *siteId, *address;
@property(nonatomic, copy) NSURLRequest *request;
@property(nonatomic, strong) WKWebView *webView;
@property(nonatomic, weak) GlassruneSites *sites;
@property(nonatomic) CGFloat scale, settledScale, radius;
@property(nonatomic) BOOL playOnLoad, loaded, needsSettle, scrollbarsHidden;
@end

@interface GlassruneSites : NSObject <WKScriptMessageHandlerWithReply>
@property(nonatomic, weak) WKWebView *page;
@property(nonatomic, strong) GlassruneSiteHost *host;
@property(nonatomic, strong) NSMutableDictionary<NSString *, GlassruneSite *> *views;
@property(nonatomic, copy) NSArray<NSString *> *lastOrder;
@property(nonatomic, weak) GlassruneSite *active;
@property(nonatomic, copy) NSArray<NSValue *> *covered;
@property(nonatomic) NSRect lastClip;
@property(nonatomic) CGFloat lastContentHeight;
@property(nonatomic) BOOL pressed;
@property(nonatomic, strong) id monitor;
- (void)send:(NSDictionary *)event;
@end

@implementation GlassruneSite

- (instancetype)initWithId:(NSString *)siteId request:(NSURLRequest *)request {
  if (!(self = [super initWithFrame:NSZeroRect])) return nil;
  _siteId = [siteId copy];
  _request = [request copy];
  _radius = -1;
  self.wantsLayer = YES;
  self.layer.masksToBounds = YES;

  WKWebViewConfiguration *config = [WKWebViewConfiguration new];
  config.websiteDataStore = sharedDataStore();
  NSString *host = request.URL.host;
  BOOL isVideo = [host isEqualToString:@"www.youtube.com"];
  config.mediaTypesRequiringUserActionForPlayback =
      isVideo ? WKAudiovisualMediaTypeNone : WKAudiovisualMediaTypeAll;
  WKContentWorld *world = [WKContentWorld worldWithName:kWorldName];
  if ([host isEqualToString:@"platform.twitter.com"]) {
    [config.userContentController addUserScript:sharedScript(kPostScript)];
    [config.userContentController addScriptMessageHandler:self contentWorld:world name:@"height"];
  } else if (isVideo) {
    [config.userContentController addUserScript:sharedScript(kVideoScript)];
    [config.userContentController addScriptMessageHandler:self contentWorld:world name:@"playing"];
  }
  config.applicationNameForUserAgent = @"Version/18.6 Safari/605.1.15";
  config.preferences.elementFullscreenEnabled = YES;

  _webView = [[WKWebView alloc] initWithFrame:NSZeroRect configuration:config];
  _webView.navigationDelegate = self;
  _webView.UIDelegate = self;
  _webView.allowsBackForwardNavigationGestures = NO;
  if ([_webView respondsToSelector:@selector(_setLayoutMode:)]) [_webView _setLayoutMode:2];
  [self addSubview:_webView];
  [_webView loadRequest:request];
  return self;
}

- (void)placeAt:(NSRect)frame scale:(CGFloat)scale radius:(CGFloat)radius hidden:(BOOL)hidden {
  BOOL first = NSIsEmptyRect(self.webView.frame);
  CGSize settled = self.webView.frame.size;
  BOOL resized = fabs(frame.size.width - settled.width) >= 0.5 ||
                 fabs(frame.size.height - settled.height) >= 0.5 ||
                 fabs(scale - self.settledScale) >= 0.005;
  if (!rectNear(frame, self.frame)) self.frame = frame;
  if (fabs(radius - self.radius) >= 0.25) {
    self.radius = radius;
    self.layer.cornerRadius = radius;
  }
  BOOL unhid = self.hidden && !hidden;
  if (self.hidden != hidden) self.hidden = hidden;
  if (!resized && !first) {
    self.scale = scale;
    if (self.needsSettle) {
      [NSObject cancelPreviousPerformRequestsWithTarget:self selector:@selector(settle) object:nil];
      self.needsSettle = NO;
      self.layer.sublayerTransform = CATransform3DIdentity;
    }
    return;
  }
  self.scale = scale;
  [NSObject cancelPreviousPerformRequestsWithTarget:self selector:@selector(settle) object:nil];
  // Always size the webView on first placement (so offscreen snapshots never capture NSZeroRect)
  // and settle immediately when unhiding at a changed size.
  if (first || unhid) { [self settle]; return; }
  if (hidden) { self.needsSettle = YES; return; }
  CGSize from = self.webView.frame.size;
  self.layer.sublayerTransform = CATransform3DMakeScale(
      frame.size.width / MAX(from.width, 1), frame.size.height / MAX(from.height, 1), 1);
  self.needsSettle = YES;
  [self performSelector:@selector(settle) withObject:nil afterDelay:0.15
                inModes:@[ NSRunLoopCommonModes ]];
}

- (void)updateScrollbars {
  // _setViewScale: shrinks page content while macOS scrollbars stay at full view points,
  // so hide scrollbars when zoomed out to prevent an oversized track from covering the page.
  BOOL hide = self.scale < kMinScrollbarScale;
  if (hide == self.scrollbarsHidden) return;
  id sheet = hideScrollbarsSheet();
  WKUserContentController *controller = self.webView.configuration.userContentController;
  if (!sheet || !controller) return;
  if (hide && [controller respondsToSelector:@selector(_addUserStyleSheet:)]) {
    [controller _addUserStyleSheet:sheet];
    self.scrollbarsHidden = YES;
  } else if (!hide && [controller respondsToSelector:@selector(_removeUserStyleSheet:)]) {
    [controller _removeUserStyleSheet:sheet];
    self.scrollbarsHidden = NO;
  }
}

- (void)settle {
  [NSObject cancelPreviousPerformRequestsWithTarget:self selector:@selector(settle) object:nil];
  if (NSIsEmptyRect(self.bounds)) return;
  self.needsSettle = NO;
  self.settledScale = self.scale;
  self.layer.sublayerTransform = CATransform3DIdentity;
  if (!rectNear(self.webView.frame, self.bounds)) self.webView.frame = self.bounds;
  if ([self.webView respondsToSelector:@selector(_setViewScale:)]) [self.webView _setViewScale:self.scale];
  else self.webView.pageZoom = self.scale;
  [self updateScrollbars];
}

- (void)close {
  [NSObject cancelPreviousPerformRequestsWithTarget:self];
  WKUserContentController *controller = self.webView.configuration.userContentController;
  [controller removeAllScriptMessageHandlers];
  [controller removeAllUserScripts];
  if ([controller respondsToSelector:@selector(_removeAllUserStyleSheets)])
    [controller _removeAllUserStyleSheets];
  self.webView.navigationDelegate = nil;
  self.webView.UIDelegate = nil;
  [self.webView stopLoading];
  [self.webView removeFromSuperview];
  self.webView = nil;
  [self removeFromSuperview];
}

- (void)report:(NSString *)type { [self.sites send:@{@"type" : type, @"id" : self.siteId}]; }
- (void)reload { if (self.loaded) [self.webView reloadFromOrigin]; else [self.webView loadRequest:self.request]; }
- (void)toggleVideo {
  if (!self.loaded) { self.playOnLoad = YES; return; }
  [self.webView evaluateJavaScript:kToggleVideo completionHandler:nil];
}

- (void)userContentController:(WKUserContentController *)controller
      didReceiveScriptMessage:(WKScriptMessage *)message {
  if ([message.name isEqualToString:@"height"] && [message.body isKindOfClass:NSNumber.class])
    [self.sites send:@{@"type" : @"height", @"id" : self.siteId, @"height" : message.body}];
  else if ([message.name isEqualToString:@"playing"] && [message.body isKindOfClass:NSNumber.class])
    [self.sites send:@{@"type" : @"playing", @"id" : self.siteId, @"playing" : message.body}];
}

- (void)webView:(WKWebView *)webView
    decidePolicyForNavigationAction:(WKNavigationAction *)action
                    decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
  NSURL *url = action.request.URL;
  BOOL inFrame = action.targetFrame && !action.targetFrame.isMainFrame;
  decide(inFrame || isWebURL(url) || [url.scheme isEqualToString:@"about"]
             ? WKNavigationActionPolicyAllow
             : WKNavigationActionPolicyCancel);
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
  self.loaded = YES;
  if (self.playOnLoad) [self toggleVideo];
  self.playOnLoad = NO;
  [webView evaluateJavaScript:@"document.title" completionHandler:^(id title, NSError *error) {
    [self.sites send:@{@"type" : @"loaded", @"id" : self.siteId,
                       @"title" : [title isKindOfClass:NSString.class] ? title : @""}];
  }];
}

- (void)failedWith:(NSError *)error {
  if ([error.domain isEqualToString:NSURLErrorDomain] && error.code == NSURLErrorCancelled) return;
  [self report:@"failed"];
}
- (void)webView:(WKWebView *)webView didFailProvisionalNavigation:(WKNavigation *)nav withError:(NSError *)error { [self failedWith:error]; }
- (void)webView:(WKWebView *)webView didFailNavigation:(WKNavigation *)nav withError:(NSError *)error { [self failedWith:error]; }
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)webView { self.loaded = NO; [self report:@"failed"]; }

- (WKWebView *)webView:(WKWebView *)webView
    createWebViewWithConfiguration:(WKWebViewConfiguration *)config
               forNavigationAction:(WKNavigationAction *)action
                    windowFeatures:(WKWindowFeatures *)features {
  if (isWebURL(action.request.URL)) [NSWorkspace.sharedWorkspace openURL:action.request.URL];
  return nil;
}

@end

@implementation GlassruneSites

- (instancetype)initWithPage:(WKWebView *)page {
  if (!(self = [super init])) return nil;
  _page = page;
  _views = [NSMutableDictionary dictionary];
  _covered = @[];
  _lastOrder = @[];
  [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(close)
                                             name:NSWindowWillCloseNotification object:page.window];
  return self;
}

- (void)close {
  [self activate:nil];
  for (GlassruneSite *site in self.views.allValues) [site close];
  [self.views removeAllObjects];
  [self.host removeFromSuperview];
  self.host = nil;
  self.page = nil;
  self.lastOrder = @[];
  self.lastClip = NSZeroRect;
  self.lastContentHeight = -1;
}

- (GlassruneSiteHost *)hostBelowPage {
  if (self.host.superview) return self.host;
  NSView *content = self.page.window.contentView;
  NSView *top = self.page;
  while (top.superview && top.superview != content) top = top.superview;
  if (!top.superview) return nil;
  self.host = [[GlassruneSiteHost alloc] initWithFrame:content.bounds];
  self.host.wantsLayer = YES;
  self.host.layer.masksToBounds = YES;
  self.lastClip = NSZeroRect;
  self.lastContentHeight = -1;
  [content addSubview:self.host positioned:NSWindowBelow relativeTo:top];
  return self.host;
}

- (void)send:(NSDictionary *)event {
  NSData *json = [NSJSONSerialization dataWithJSONObject:event options:0 error:nil];
  NSString *detail = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
  [self.page evaluateJavaScript:[NSString stringWithFormat:
      @"window.dispatchEvent(new CustomEvent('glassrune-site',{detail:%@}))", detail]
              completionHandler:nil];
}

- (void)clipTo:(NSRect)clip {
  NSView *content = self.host.superview;
  if (!content) return;
  CGFloat contentHeight = NSHeight(content.bounds);
  if (rectNear(clip, self.lastClip) && fabs(contentHeight - self.lastContentHeight) < 0.25) return;
  self.lastClip = clip;
  self.lastContentHeight = contentHeight;
  NSRect frame = clip;
  if (!content.isFlipped) frame.origin.y = contentHeight - NSMaxY(clip);
  self.host.frame = frame;
  self.host.bounds = clip;
}

- (void)sync:(NSDictionary *)message {
  NSArray<NSDictionary *> *wanted = message[@"views"] ?: @[];
  // Fast path during pure pan: same IDs, URLs and z-order as previous frame.
  BOOL sameSet = wanted.count == self.lastOrder.count && wanted.count == self.views.count;
  for (NSUInteger i = 0; sameSet && i < wanted.count; i++) {
    NSDictionary *item = wanted[i];
    NSString *siteId = item[@"id"];
    if (![siteId isEqualToString:self.lastOrder[i]] ||
        ![item[@"url"] isEqual:self.views[siteId].address]) {
      sameSet = NO;
    }
  }
  if (!sameSet) {
    NSDictionary *urls = [NSDictionary dictionaryWithObjects:[wanted valueForKey:@"url"]
                                                     forKeys:[wanted valueForKey:@"id"]];
    for (NSString *siteId in self.views.allKeys) {
      if ([urls[siteId] isEqual:self.views[siteId].address]) continue;
      if (self.active == self.views[siteId]) [self activate:nil];
      [self.views[siteId] close];
      [self.views removeObjectForKey:siteId];
    }
  }

  if (wanted.count > 0) {
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    if ([self hostBelowPage]) [self clipTo:rectFrom(message[@"clip"])];
    GlassruneSite *below = nil;
    NSMutableArray<NSString *> *order = sameSet ? nil : [NSMutableArray arrayWithCapacity:wanted.count];
    for (NSDictionary *item in wanted) {
      GlassruneSite *site = self.views[item[@"id"]] ?: [self open:item];
      if (!site) continue;
      [order addObject:site.siteId];
      NSRect frame = rectFrom(item);
      [site placeAt:frame scale:[item[@"scale"] doubleValue]
             radius:[item[@"radius"] doubleValue]
             hidden:!NSIntersectsRect(frame, self.host.bounds)];
      if (!sameSet && below) {
        NSArray<NSView *> *subs = self.host.subviews;
        if ([subs indexOfObjectIdenticalTo:site] < [subs indexOfObjectIdenticalTo:below])
          [self.host addSubview:site positioned:NSWindowAbove relativeTo:below];
      }
      below = site;
    }
    if (!sameSet) self.lastOrder = order;
    [CATransaction commit];
  } else {
    self.lastOrder = @[];
  }

  NSMutableArray *covered = [NSMutableArray array];
  for (NSDictionary *rect in message[@"covered"])
    [covered addObject:[NSValue valueWithRect:rectFrom(rect)]];
  self.covered = covered;
  id active = message[@"active"];
  [self activate:[active isKindOfClass:NSString.class] ? self.views[active] : nil];
}

- (GlassruneSite *)open:(NSDictionary *)item {
  NSURL *url = [NSURL URLWithString:item[@"url"]];
  GlassruneSiteHost *host = [self hostBelowPage];
  if (!host || !isWebURL(url)) return nil;
  NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url];
  if (item[@"referrer"]) [request setValue:item[@"referrer"] forHTTPHeaderField:@"Referer"];
  GlassruneSite *site = [[GlassruneSite alloc] initWithId:item[@"id"] request:request];
  site.sites = self;
  site.address = item[@"url"];
  [host addSubview:site];
  return (self.views[item[@"id"]] = site);
}

- (void)activate:(GlassruneSite *)site {
  GlassruneSite *before = self.active;
  if (site == before) return;
  self.active = site;
  self.pressed = NO;
  NSWindow *window = self.page.window;
  if (site) {
    [site settle];
    [window makeFirstResponder:site.webView];
    if (!self.monitor) {
      NSEventMask mask = NSEventMaskLeftMouseDown | NSEventMaskLeftMouseUp |
                         NSEventMaskLeftMouseDragged | NSEventMaskRightMouseDown |
                         NSEventMaskRightMouseUp | NSEventMaskMouseMoved |
                         NSEventMaskScrollWheel | NSEventMaskKeyDown;
      __weak GlassruneSites *weakSelf = self;
      self.monitor = [NSEvent addLocalMonitorForEventsMatchingMask:mask handler:^NSEvent *(NSEvent *event) {
        GlassruneSites *sites = weakSelf;
        return sites && [sites take:event] ? nil : event;
      }];
    }
    return;
  }
  if (self.monitor) [NSEvent removeMonitor:self.monitor];
  self.monitor = nil;
  NSResponder *focused = window.firstResponder;
  if ([focused isKindOfClass:NSView.class] && [(NSView *)focused isDescendantOf:before])
    [window makeFirstResponder:self.page];
}

- (BOOL)take:(NSEvent *)event {
  GlassruneSite *site = self.active;
  if (!site || event.window != self.page.window) return NO;
  WKWebView *webView = site.webView;
  if (event.type == NSEventTypeKeyDown) {
    NSResponder *focused = event.window.firstResponder;
    if (![focused isKindOfClass:NSView.class] || ![(NSView *)focused isDescendantOf:site]) return NO;
    NSEventModifierFlags flags = event.modifierFlags & NSEventModifierFlagDeviceIndependentFlagsMask;
    BOOL escape = event.keyCode == 53;
    BOOL reload = [event.charactersIgnoringModifiers.lowercaseString isEqualToString:@"r"] &&
                  (flags & NSEventModifierFlagCommand) && (flags & NSEventModifierFlagShift);
    if (!escape && !reload) return NO;
    [site report:escape ? @"exit" : @"reload"];
    return YES;
  }
  NSPoint point = [self.host convertPoint:event.locationInWindow fromView:nil];
  BOOL inside = NSPointInRect(point, NSIntersectionRect(site.frame, self.host.bounds));
  for (NSValue *rect in self.covered) if (NSPointInRect(point, rect.rectValue)) inside = NO;
  switch (event.type) {
    case NSEventTypeLeftMouseDown:
      if (!inside) return NO;
      self.pressed = YES;
      [event.window makeFirstResponder:webView];
      [webView mouseDown:event];
      return YES;
    case NSEventTypeLeftMouseDragged: if (!self.pressed) return NO; [webView mouseDragged:event]; return YES;
    case NSEventTypeLeftMouseUp: if (!self.pressed) return NO; self.pressed = NO; [webView mouseUp:event]; return YES;
    case NSEventTypeRightMouseDown: if (!inside) return NO; [webView rightMouseDown:event]; return YES;
    case NSEventTypeRightMouseUp: if (!inside) return NO; [webView rightMouseUp:event]; return YES;
    case NSEventTypeMouseMoved: if (!inside) return NO; [webView mouseMoved:event]; return YES;
    case NSEventTypeScrollWheel:
      // Cmd or Ctrl with the wheel zooms the board.
      if (!inside || (event.modifierFlags & (NSEventModifierFlagCommand | NSEventModifierFlagControl))) return NO;
      [webView scrollWheel:event];
      return YES;
    default: return NO;
  }
}

- (void)snapshot:(NSDictionary *)message reply:(void (^)(id, NSString *))reply {
  GlassruneSite *site = self.views[message[@"id"]];
  if (!site.loaded) { reply(NSNull.null, nil); return; }
  WKSnapshotConfiguration *config = [WKSnapshotConfiguration new];
  config.snapshotWidth = message[@"width"];
  [site.webView takeSnapshotWithConfiguration:config completionHandler:^(NSImage *image, NSError *error) {
    CGImageRef cg = [image CGImageForProposedRect:NULL context:nil hints:nil];
    if (!cg) { reply(NSNull.null, nil); return; }
    CGImageRetain(cg);
    // Stream CGImage -> JPEG directly via ImageIO on a utility queue (no NSBitmapImageRep copy).
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
      NSMutableData *jpeg = [NSMutableData data];
      CGImageDestinationRef dst =
          CGImageDestinationCreateWithData((__bridge CFMutableDataRef)jpeg,
                                           (__bridge CFStringRef)UTTypeJPEG.identifier, 1, NULL);
      if (dst) {
        CGImageDestinationAddImage(dst, cg, (__bridge CFDictionaryRef)@{
          (__bridge NSString *)kCGImageDestinationLossyCompressionQuality : @0.78
        });
        if (!CGImageDestinationFinalize(dst)) jpeg = nil;
        CFRelease(dst);
      } else jpeg = nil;
      CGImageRelease(cg);
      NSString *url = jpeg.length
          ? [@"data:image/jpeg;base64," stringByAppendingString:[jpeg base64EncodedStringWithOptions:0]]
          : nil;
      dispatch_async(dispatch_get_main_queue(), ^{ reply(url ?: NSNull.null, nil); });
    });
  }];
}

- (void)userContentController:(WKUserContentController *)controller
      didReceiveScriptMessage:(WKScriptMessage *)message
                 replyHandler:(void (^)(id, NSString *))reply {
  NSDictionary *body = message.body;
  if (!self.page || !message.frameInfo.isMainFrame || ![body isKindOfClass:NSDictionary.class]) {
    reply(nil, @"Not allowed");
    return;
  }
  NSString *type = body[@"type"];
  if ([type isEqualToString:@"snapshot"]) { [self snapshot:body reply:reply]; return; }
  if ([type isEqualToString:@"sync"]) [self sync:body];
  else if ([type isEqualToString:@"reload"]) [self.views[body[@"id"]] reload];
  else if ([type isEqualToString:@"toggle-video"]) [self.views[body[@"id"]] toggleVideo];
  else if ([type isEqualToString:@"take-images"])
    objc_setAssociatedObject(self.page, &kTakesImages, body[@"on"], OBJC_ASSOCIATION_RETAIN);
  reply(NSNull.null, nil);
}

@end

static WKWebView *pageIn(NSView *view) {
  if ([view isKindOfClass:WKWebView.class]) return (WKWebView *)view;
  for (NSView *sub in view.subviews) {
    WKWebView *found = pageIn(sub);
    if (found) return found;
  }
  return nil;
}

bool glassrune_install_site_views(void *windowPtr) {
  __block bool ok = false;
  dispatch_block_t install = ^{
    WKWebView *page = pageIn(((__bridge NSWindow *)windowPtr).contentView);
    if (!page) return;
    WKUserContentController *uc = page.configuration.userContentController;
    [uc removeScriptMessageHandlerForName:kHandlerName contentWorld:WKContentWorld.pageWorld];
    [uc addScriptMessageHandlerWithReply:[[GlassruneSites alloc] initWithPage:page]
                            contentWorld:WKContentWorld.pageWorld name:kHandlerName];
    ok = true;
  };
  if (NSThread.isMainThread) install();
  else dispatch_sync(dispatch_get_main_queue(), install);
  return ok;
}
