// Live sites on a canvas board. Each one is a WKWebView behind the app's own
// transparent page, which leaves a hole where the site shows. Most sites refuse
// to load in an <iframe>, and a view of their own also keeps them away from the
// app's bridge.
//
// The page talks to this file directly (src/mainview/lib/site-views.ts) through
// a script message handler: positions change on every frame of a pan, too often
// for a round trip through Bun.

#import <Cocoa/Cocoa.h>
#import <QuartzCore/QuartzCore.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>

static NSString *const kHandlerName = @"glassruneSites";
// Sites keep their cookies apart from the app's own page.
static NSString *const kDataStoreId = @"6E0B7F3C-52C4-4B8E-9C41-0E5B5A1D7A10";
static const NSTimeInterval kSettleDelay = 0.15;

// Runs in a world of its own, where a site can't reach the handler.
static NSString *const kPostWorld = @"glassrune";
// An X post tells whoever embeds it how tall its card is.
static NSString *const kPostScript =
    @"addEventListener('message',({data})=>{const m=data?.['twttr.embed'];"
     "if(m?.method==='twttr.private.resize')"
     "webkit.messageHandlers.height.postMessage(Number(m.params?.[0]?.height)||0)})";
// YouTube's player element carries its own API.
static NSString *const kToggleVideo =
    @"(()=>{const p=document.getElementById('movie_player');if(!p?.playVideo)return;"
     "[1,3].includes(p.getPlayerState())?p.pauseVideo():p.playVideo()})()";

// Lays the page out at (view size / scale) and draws it at `scale`, without a
// new layout when the scale changes. `pageZoom` is the public second best.
@interface WKWebView (GlassrunePrivate)
- (void)_setLayoutMode:(NSUInteger)mode;
- (void)_setViewScale:(CGFloat)scale;
@end
static const NSUInteger kLayoutFromViewScale = 2;

static NSRect rectFrom(NSDictionary *value) {
  return NSMakeRect([value[@"x"] doubleValue], [value[@"y"] doubleValue],
                    [value[@"width"] doubleValue], [value[@"height"] doubleValue]);
}

static BOOL isWebURL(NSURL *url) {
  NSString *scheme = url.scheme.lowercaseString;
  return [scheme isEqualToString:@"http"] || [scheme isEqualToString:@"https"];
}

/// Top-left origin, like the page. Never takes a click itself: the page is on top.
@interface GlassruneSiteHost : NSView
@end
@implementation GlassruneSiteHost
- (BOOL)isFlipped { return YES; }
- (NSView *)hitTest:(NSPoint)point { return nil; }
@end

@class GlassruneSites;

static char kTakesImages;

/// Whether the page handles images dropped from Finder itself, as a board does.
/// Used by app_integration.m.
bool glassrune_page_takes_images(id page) {
  return [objc_getAssociatedObject(page, &kTakesImages) boolValue];
}

@interface GlassruneSite
    : GlassruneSiteHost <WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler>
@property(nonatomic, copy) NSString *siteId;
@property(nonatomic, copy) NSURLRequest *request;
@property(nonatomic, copy) NSString *address;
@property(nonatomic, strong) WKWebView *webView;
@property(nonatomic, weak) GlassruneSites *sites;
@property(nonatomic) CGFloat scale;
/// Play the video as soon as its player is ready.
@property(nonatomic) BOOL playOnLoad;
@property(nonatomic) BOOL loaded;
@end

/// The sites of one window.
@interface GlassruneSites : NSObject <WKScriptMessageHandlerWithReply>
@property(nonatomic, weak) WKWebView *page;
@property(nonatomic, strong) GlassruneSiteHost *host;
@property(nonatomic, strong) NSMutableDictionary<NSString *, GlassruneSite *> *views;
/// The site the person is using: it gets the mouse and the keyboard.
@property(nonatomic, weak) GlassruneSite *active;
/// Parts of the page above the active site that keep their own clicks.
@property(nonatomic, copy) NSArray<NSValue *> *covered;
@property(nonatomic) BOOL pressed;
@property(nonatomic, strong) id monitor;
- (void)send:(NSDictionary *)event;
@end

@implementation GlassruneSite

- (instancetype)initWithId:(NSString *)siteId request:(NSURLRequest *)request {
  self = [super initWithFrame:NSZeroRect];
  if (!self) return nil;
  _siteId = [siteId copy];
  _request = [request copy];
  self.wantsLayer = YES;
  self.layer.masksToBounds = YES;

  WKWebViewConfiguration *configuration = [WKWebViewConfiguration new];
  configuration.websiteDataStore =
      [WKWebsiteDataStore dataStoreForIdentifier:[[NSUUID alloc] initWithUUIDString:kDataStoreId]];
  // Only an embedded player may start by itself, after a click on the board.
  BOOL isVideo = [request.URL.host isEqualToString:@"www.youtube.com"];
  configuration.mediaTypesRequiringUserActionForPlayback =
      isVideo ? WKAudiovisualMediaTypeNone : WKAudiovisualMediaTypeAll;
  if ([request.URL.host isEqualToString:@"platform.twitter.com"]) {
    WKContentWorld *world = [WKContentWorld worldWithName:kPostWorld];
    WKUserContentController *controller = configuration.userContentController;
    [controller addUserScript:[[WKUserScript alloc]
                                    initWithSource:kPostScript
                                     injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                  forMainFrameOnly:YES
                                    inContentWorld:world]];
    [controller addScriptMessageHandler:self contentWorld:world name:@"height"];
  }
  // Without a Safari version many sites call this an unsupported browser.
  configuration.applicationNameForUserAgent = @"Version/18.6 Safari/605.1.15";
  configuration.preferences.elementFullscreenEnabled = YES;

  _webView = [[WKWebView alloc] initWithFrame:NSZeroRect configuration:configuration];
  _webView.navigationDelegate = self;
  _webView.UIDelegate = self;
  if ([_webView respondsToSelector:@selector(_setLayoutMode:)]) {
    [_webView _setLayoutMode:kLayoutFromViewScale];
  }
  [self addSubview:_webView];
  [_webView loadRequest:request];
  return self;
}

/// Follows the page at once by stretching the picture, then settles on the
/// real size once the zoom rests.
- (void)placeAt:(NSRect)frame scale:(CGFloat)scale radius:(CGFloat)radius {
  BOOL first = NSIsEmptyRect(self.webView.frame);
  BOOL resized = !NSEqualSizes(frame.size, self.frame.size) || scale != self.scale;
  if (!NSEqualRects(frame, self.frame)) self.frame = frame;
  self.layer.cornerRadius = radius;
  if (!resized && !first) return;
  self.scale = scale;
  [NSObject cancelPreviousPerformRequestsWithTarget:self selector:@selector(settle) object:nil];
  if (first) {
    [self settle];
    return;
  }
  CGSize from = self.webView.frame.size;
  self.layer.sublayerTransform = CATransform3DMakeScale(
      frame.size.width / MAX(from.width, 1), frame.size.height / MAX(from.height, 1), 1);
  [self performSelector:@selector(settle) withObject:nil afterDelay:kSettleDelay
                inModes:@[ NSRunLoopCommonModes ]];
}

- (void)settle {
  [NSObject cancelPreviousPerformRequestsWithTarget:self selector:@selector(settle) object:nil];
  if (NSIsEmptyRect(self.bounds)) return;
  self.layer.sublayerTransform = CATransform3DIdentity;
  self.webView.frame = self.bounds;
  if ([self.webView respondsToSelector:@selector(_setViewScale:)]) {
    [self.webView _setViewScale:self.scale];
  } else {
    self.webView.pageZoom = self.scale;
  }
}

- (void)close {
  [NSObject cancelPreviousPerformRequestsWithTarget:self];
  // It holds on to its handler, which is this view.
  [self.webView.configuration.userContentController removeAllScriptMessageHandlers];
  self.webView.navigationDelegate = nil;
  self.webView.UIDelegate = nil;
  [self.webView stopLoading];
  [self.webView removeFromSuperview];
  [self removeFromSuperview];
}

- (void)report:(NSString *)type {
  [self.sites send:@{@"type" : type, @"id" : self.siteId}];
}

- (void)userContentController:(WKUserContentController *)controller
      didReceiveScriptMessage:(WKScriptMessage *)message {
  if (![message.body isKindOfClass:NSNumber.class]) return;
  [self.sites send:@{@"type" : @"height", @"id" : self.siteId, @"height" : message.body}];
}

/// Past the cache, or from the start when it never loaded.
- (void)reload {
  if (self.loaded) [self.webView reloadFromOrigin];
  else [self.webView loadRequest:self.request];
}

- (void)toggleVideo {
  if (!self.loaded) {
    self.playOnLoad = YES;
    return;
  }
  [self.webView evaluateJavaScript:kToggleVideo completionHandler:nil];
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
  // `webView.title` lags behind the page.
  [webView evaluateJavaScript:@"document.title"
            completionHandler:^(id title, NSError *error) {
    [self.sites send:@{
      @"type" : @"loaded",
      @"id" : self.siteId,
      @"title" : [title isKindOfClass:NSString.class] ? title : @"",
    }];
  }];
}

- (void)failedWith:(NSError *)error {
  // A click on another link cancels the load before it.
  if ([error.domain isEqualToString:NSURLErrorDomain] && error.code == NSURLErrorCancelled) return;
  [self report:@"failed"];
}

- (void)webView:(WKWebView *)webView
    didFailProvisionalNavigation:(WKNavigation *)navigation
                       withError:(NSError *)error {
  [self failedWith:error];
}

- (void)webView:(WKWebView *)webView
    didFailNavigation:(WKNavigation *)navigation
            withError:(NSError *)error {
  [self failedWith:error];
}

- (void)webViewWebContentProcessDidTerminate:(WKWebView *)webView {
  self.loaded = NO;
  [self report:@"failed"];
}

/// New windows open in the browser.
- (WKWebView *)webView:(WKWebView *)webView
    createWebViewWithConfiguration:(WKWebViewConfiguration *)configuration
               forNavigationAction:(WKNavigationAction *)action
                    windowFeatures:(WKWindowFeatures *)features {
  if (isWebURL(action.request.URL)) [NSWorkspace.sharedWorkspace openURL:action.request.URL];
  return nil;
}

@end

@implementation GlassruneSites

- (instancetype)initWithPage:(WKWebView *)page {
  self = [super init];
  if (!self) return nil;
  _page = page;
  _views = [NSMutableDictionary dictionary];
  _covered = @[];
  [NSNotificationCenter.defaultCenter addObserver:self
                                         selector:@selector(close)
                                             name:NSWindowWillCloseNotification
                                           object:page.window];
  return self;
}

/// An X post and its web view hold on to each other, so they have to be closed.
- (void)close {
  [self activate:nil];
  for (GlassruneSite *site in self.views.allValues) [site close];
  [self.views removeAllObjects];
  [self.host removeFromSuperview];
  self.host = nil;
  self.page = nil;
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

/// Sites show inside `clip` only, where the board is. Places stay in the page's
/// own coordinates.
- (void)clipTo:(NSRect)clip {
  NSView *content = self.host.superview;
  if (!content) return;
  NSRect frame = clip;
  if (!content.isFlipped) frame.origin.y = NSHeight(content.bounds) - NSMaxY(clip);
  self.host.frame = frame;
  self.host.bounds = clip;
}

/// `views` is the whole truth, bottom to top: what is missing from it closes.
- (void)sync:(NSDictionary *)message {
  NSArray<NSDictionary *> *wanted = message[@"views"] ?: @[];
  // One that got another address is opened anew.
  NSDictionary *addresses = [NSDictionary dictionaryWithObjects:[wanted valueForKey:@"url"]
                                                        forKeys:[wanted valueForKey:@"id"]];
  for (NSString *siteId in self.views.allKeys) {
    if ([addresses[siteId] isEqual:self.views[siteId].address]) continue;
    if (self.active == self.views[siteId]) [self activate:nil];
    [self.views[siteId] close];
    [self.views removeObjectForKey:siteId];
  }

  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  if (wanted.count > 0 && [self hostBelowPage]) [self clipTo:rectFrom(message[@"clip"])];
  GlassruneSite *below = nil;
  for (NSDictionary *item in wanted) {
    GlassruneSite *site = self.views[item[@"id"]] ?: [self open:item];
    if (!site) continue;
    NSRect frame = rectFrom(item);
    [site placeAt:frame scale:[item[@"scale"] doubleValue] radius:[item[@"radius"] doubleValue]];
    site.hidden = !NSIntersectsRect(frame, self.host.bounds);
    NSUInteger index = [self.host.subviews indexOfObject:site];
    NSUInteger last = below ? [self.host.subviews indexOfObject:below] : NSNotFound;
    if (below && index < last) {
      [self.host addSubview:site positioned:NSWindowAbove relativeTo:below];
    }
    below = site;
  }
  [CATransaction commit];

  NSMutableArray *covered = [NSMutableArray array];
  for (NSDictionary *rect in message[@"covered"]) {
    [covered addObject:[NSValue valueWithRect:rectFrom(rect)]];
  }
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
  GlassruneSite *site = [[GlassruneSite alloc] initWithId:item[@"id"]
                                                  request:request];
  site.sites = self;
  site.address = item[@"url"];
  [host addSubview:site];
  self.views[item[@"id"]] = site;
  return site;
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
    [self watchEvents];
    return;
  }
  if (self.monitor) [NSEvent removeMonitor:self.monitor];
  self.monitor = nil;
  NSResponder *focused = window.firstResponder;
  if ([focused isKindOfClass:NSView.class] && [(NSView *)focused isDescendantOf:before]) {
    [window makeFirstResponder:self.page];
  }
}

/// The page is on top, so AppKit would give it every click. While a site is in
/// use, the events above it are handed to the site instead.
- (void)watchEvents {
  if (self.monitor) return;
  NSEventMask mask = NSEventMaskLeftMouseDown | NSEventMaskLeftMouseUp | NSEventMaskLeftMouseDragged |
                     NSEventMaskRightMouseDown | NSEventMaskRightMouseUp | NSEventMaskMouseMoved |
                     NSEventMaskScrollWheel | NSEventMaskKeyDown;
  __weak GlassruneSites *weakSelf = self;
  self.monitor = [NSEvent addLocalMonitorForEventsMatchingMask:mask
                                                       handler:^NSEvent *(NSEvent *event) {
    GlassruneSites *sites = weakSelf;
    return sites && [sites take:event] ? nil : event;
  }];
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
  BOOL inside = NSPointInRect(point, site.frame);
  for (NSValue *rect in self.covered) {
    if (NSPointInRect(point, rect.rectValue)) inside = NO;
  }

  switch (event.type) {
    case NSEventTypeLeftMouseDown:
      if (!inside) return NO;
      self.pressed = YES;
      [event.window makeFirstResponder:webView];
      [webView mouseDown:event];
      return YES;
    case NSEventTypeLeftMouseDragged:
      if (!self.pressed) return NO;
      [webView mouseDragged:event];
      return YES;
    case NSEventTypeLeftMouseUp:
      if (!self.pressed) return NO;
      self.pressed = NO;
      [webView mouseUp:event];
      return YES;
    default:
      break;
  }
  if (!inside) return NO;
  switch (event.type) {
    case NSEventTypeRightMouseDown: [webView rightMouseDown:event]; return YES;
    case NSEventTypeRightMouseUp: [webView rightMouseUp:event]; return YES;
    case NSEventTypeMouseMoved: [webView mouseMoved:event]; return YES;
    case NSEventTypeScrollWheel:
      // Cmd or Ctrl with the wheel zooms the board.
      if (event.modifierFlags & (NSEventModifierFlagCommand | NSEventModifierFlagControl)) return NO;
      [webView scrollWheel:event];
      return YES;
    default: return NO;
  }
}

- (void)snapshot:(NSDictionary *)message reply:(void (^)(id, NSString *))reply {
  GlassruneSite *site = self.views[message[@"id"]];
  if (!site.loaded) {
    reply(NSNull.null, nil);
    return;
  }
  WKSnapshotConfiguration *configuration = [WKSnapshotConfiguration new];
  configuration.snapshotWidth = message[@"width"];
  [site.webView takeSnapshotWithConfiguration:configuration
                            completionHandler:^(NSImage *image, NSError *error) {
    CGImageRef picture = [image CGImageForProposedRect:NULL context:nil hints:nil];
    if (!picture) {
      reply(NSNull.null, nil);
      return;
    }
    NSData *jpeg = [[[NSBitmapImageRep alloc] initWithCGImage:picture]
        representationUsingType:NSBitmapImageFileTypeJPEG
                     properties:@{NSImageCompressionFactor : @0.8}];
    reply([@"data:image/jpeg;base64,"
              stringByAppendingString:[jpeg base64EncodedStringWithOptions:0]], nil);
  }];
}

/// The ids of the sites that play sound or video now.
- (void)playing:(void (^)(id, NSString *))reply {
  NSMutableArray *playing = [NSMutableArray array];
  dispatch_group_t group = dispatch_group_create();
  for (GlassruneSite *site in self.views.allValues) {
    dispatch_group_enter(group);
    [site.webView requestMediaPlaybackStateWithCompletionHandler:^(WKMediaPlaybackState state) {
      if (state == WKMediaPlaybackStatePlaying) [playing addObject:site.siteId];
      dispatch_group_leave(group);
    }];
  }
  dispatch_group_notify(group, dispatch_get_main_queue(), ^{ reply(playing, nil); });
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
  if ([type isEqualToString:@"snapshot"]) {
    [self snapshot:body reply:reply];
    return;
  }
  if ([type isEqualToString:@"playing"]) {
    [self playing:reply];
    return;
  }
  if ([type isEqualToString:@"sync"]) [self sync:body];
  if ([type isEqualToString:@"reload"]) [self.views[body[@"id"]] reload];
  if ([type isEqualToString:@"toggle-video"]) [self.views[body[@"id"]] toggleVideo];
  if ([type isEqualToString:@"take-images"]) {
    objc_setAssociatedObject(self.page, &kTakesImages, body[@"on"], OBJC_ASSOCIATION_RETAIN);
  }
  reply(NSNull.null, nil);
}

@end

static WKWebView *pageIn(NSView *view) {
  if ([view isKindOfClass:WKWebView.class]) return (WKWebView *)view;
  for (NSView *subview in view.subviews) {
    WKWebView *found = pageIn(subview);
    if (found) return found;
  }
  return nil;
}

/// Lets the page of `windowPtr` show live sites. The page's own content
/// controller keeps the handler alive, so it goes away with the window.
bool glassrune_install_site_views(void *windowPtr) {
  __block bool ok = false;
  dispatch_block_t install = ^{
    WKWebView *page = pageIn(((__bridge NSWindow *)windowPtr).contentView);
    if (!page) return;
    WKUserContentController *controller = page.configuration.userContentController;
    [controller removeScriptMessageHandlerForName:kHandlerName contentWorld:WKContentWorld.pageWorld];
    [controller addScriptMessageHandlerWithReply:[[GlassruneSites alloc] initWithPage:page]
                                    contentWorld:WKContentWorld.pageWorld
                                            name:kHandlerName];
    ok = true;
  };
  if (NSThread.isMainThread) install();
  else dispatch_sync(dispatch_get_main_queue(), install);
  return ok;
}
