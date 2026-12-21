// Shop CA pinning for a register paired with a LAN shop server
// (docs/architecture/local-pos-server-lan.md, M2). JavaScript: apps/mobile/src/lib/shopTrust.ts.
//
// - HTTP (fetch/XHR): React Native's RCTHTTPRequestHandler has no server-trust challenge handler,
//   so one is added before its NSURLSession is created. Unpinned hosts keep default handling.
// - WebSocket: SocketRocket's own certificate pinning only checks that a certificate *appears* in
//   the chain, which anyone can do with a public CA certificate. Pinned hosts therefore get a policy
//   that validates the chain against the shop CA as the only anchor; others keep the default.

#import <objc/runtime.h>

#import <React/RCTBridgeModule.h>
#import <SocketRocket/SRSecurityPolicy.h>
#import <SocketRocket/SRWebSocket.h>

#import "BmsShopTrustVerifier.h"

static NSDictionary<NSString *, NSString *> *BmsPins;
static NSObject *BmsPinsLock;

static NSString *_Nullable BmsPinForHost(NSString *_Nullable host)
{
  if (host == nil) return nil;
  @synchronized(BmsPinsLock) {
    return BmsPins[host];
  }
}

@interface BmsShopTrustSRPolicy : SRSecurityPolicy
- (instancetype)initWithHost:(NSString *)host pin:(NSString *)pin;
@end

@implementation BmsShopTrustSRPolicy {
  NSString *_host;
  NSString *_pin;
}

- (instancetype)initWithHost:(NSString *)host pin:(NSString *)pin
{
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
  // The stream must not reject the shop CA itself; evaluateServerTrust decides instead.
  if ((self = [super initWithCertificateChainValidationEnabled:NO])) {
#pragma clang diagnostic pop
    _host = [host copy];
    _pin = [pin copy];
  }
  return self;
}

- (BOOL)evaluateServerTrust:(SecTrustRef)serverTrust forDomain:(NSString *)domain
{
  if (![domain isEqualToString:_host] || ![BmsPinForHost(domain) isEqualToString:_pin]) return NO;
  return BmsShopTrustEvaluate(serverTrust, domain, _pin);
}

@end

// Installs both hooks when the binary loads, before React Native creates its URL session or any
// socket. (RCT_EXPORT_MODULE defines +load for the module class itself, so this is its own class.)
@interface BmsShopTrustInstaller : NSObject
@end

@implementation BmsShopTrustInstaller

+ (void)load
{
  BmsPinsLock = [NSObject new];
  BmsPins = @{};
  [self installHttpChallengeHandler];
  [self installWebSocketPolicy];
}

+ (void)installHttpChallengeHandler
{
  Class handler = NSClassFromString(@"RCTHTTPRequestHandler");
  SEL selector = @selector(URLSession:didReceiveChallenge:completionHandler:);
  if (handler == Nil) return; // No React Native networking: nothing to protect.
  IMP imp = imp_implementationWithBlock(^(id self_, NSURLSession *session, NSURLAuthenticationChallenge *challenge,
                                          void (^completion)(NSURLSessionAuthChallengeDisposition, NSURLCredential *)) {
    NSURLProtectionSpace *space = challenge.protectionSpace;
    NSString *pin = [space.authenticationMethod isEqualToString:NSURLAuthenticationMethodServerTrust]
        ? BmsPinForHost(space.host)
        : nil;
    if (pin == nil) {
      completion(NSURLSessionAuthChallengePerformDefaultHandling, nil);
    } else if (BmsShopTrustEvaluate(space.serverTrust, space.host, pin)) {
      completion(NSURLSessionAuthChallengeUseCredential, [NSURLCredential credentialForTrust:space.serverTrust]);
    } else {
      completion(NSURLSessionAuthChallengeCancelAuthenticationChallenge, nil);
    }
  });
  // If a later React Native implements this method itself, it is left alone and pinned hosts
  // fail closed (the system trust store does not hold the shop CA).
  if (!class_addMethod(handler, selector, imp, "v@:@@@?")) {
    NSLog(@"[BmsShopTrust] RCTHTTPRequestHandler already handles challenges; shop pins not applied to HTTP");
  }
}

+ (void)installWebSocketPolicy
{
  SEL selector = @selector(initWithURLRequest:protocols:);
  Method method = class_getInstanceMethod([SRWebSocket class], selector);
  if (method == NULL) return;
  typedef id (*InitIMP)(id, SEL, NSURLRequest *, NSArray<NSString *> *);
  InitIMP original = (InitIMP)method_getImplementation(method);
  IMP replacement = imp_implementationWithBlock(^id(SRWebSocket *socket, NSURLRequest *request, NSArray<NSString *> *protocols) {
    NSString *host = request.URL.host;
    NSString *pin = BmsPinForHost(host);
    if (pin == nil) return original(socket, selector, request, protocols);
    return [socket initWithURLRequest:request
                            protocols:protocols
                       securityPolicy:[[BmsShopTrustSRPolicy alloc] initWithHost:host pin:pin]];
  });
  method_setImplementation(method, replacement);
}

@end

@interface BmsShopTrust : NSObject <RCTBridgeModule>
@end

@implementation BmsShopTrust

RCT_EXPORT_MODULE(BmsShopTrust)

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

RCT_EXPORT_METHOD(setPinnedHosts : (NSArray *)entries resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
{
  NSMutableDictionary<NSString *, NSString *> *next = [NSMutableDictionary new];
  if (![entries isKindOfClass:NSArray.class] || entries.count > 4) {
    reject(@"SHOP_TRUST_INVALID", @"Invalid pinned hosts", nil);
    return;
  }
  for (id entry in entries) {
    NSString *host = [entry isKindOfClass:NSDictionary.class] ? entry[@"host"] : nil;
    NSString *pin = [entry isKindOfClass:NSDictionary.class] ? entry[@"pin"] : nil;
    if (![host isKindOfClass:NSString.class] || ![pin isKindOfClass:NSString.class] ||
        !BmsShopTrustIsPrivateIPv4(host) || !BmsShopTrustIsPin(pin) || (next[host] && ![next[host] isEqualToString:pin])) {
      reject(@"SHOP_TRUST_INVALID", @"A shop CA can only be pinned for a private IPv4 address", nil);
      return;
    }
    next[host] = pin;
  }
  @synchronized(BmsPinsLock) {
    BmsPins = [next copy];
  }
  resolve(nil);
}

RCT_EXPORT_METHOD(getPinnedHosts : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
{
  NSMutableArray *out = [NSMutableArray new];
  @synchronized(BmsPinsLock) {
    [BmsPins enumerateKeysAndObjectsUsingBlock:^(NSString *host, NSString *pin, BOOL *stop) {
      [out addObject:@{@"host" : host, @"pin" : pin}];
    }];
  }
  resolve(out);
}

@end
