// Noroshi の Tor（iPhone）：起動のいちばん初めに Tor の道を敷く（docs/notes/tor-native.md）。
//
// +load は main より前に動く。本人の印（noroshi.tor.enabled）がオンのときだけ、URLSession の設定と URLSession を作る口を差し替えて、
// どの通信にも SOCKSv5 の 127.0.0.1:39050（Tor）を付ける。
//   - NSURLSessionConfiguration の defaultSessionConfiguration・ephemeralSessionConfiguration
//     （React Native の fetch・SDWebImage（expo-image）・expo-file-system・expo-updates が使う）
//   - NSURLSession の sessionWithConfiguration:・sessionWithConfiguration:delegate:delegateQueue:（ほかの作り方の設定も拾う）
//   - NSURLSession の sharedSession（expo-file-system・expo-asset などが使う。Tor の設定で作ったものを返す）
// 途中で敷き直さない（すでに作られた URLSession・使い回しの接続に、ふつうの道が残るため）。
// 番号を決めているので、Tor が動く前の通信はつながらずに失敗する（閉じたほうに倒す）。
// 名前の問い合わせ（DNS）は端末でせず、SOCKS に名前のまま渡す（iOS 17 から proxyConfigurations の SOCKSv5、それより前は
// connectionProxyDictionary の SOCKS5。iCepa の TORController の getConnectionProxyDictionary と同じ形）。
// このパソコン（localhost・127.0.0.1・::1）だけは Tor に通さない（開発のテスト用リレー。外へは出ない。iOS 17 から）。
#import "NoroshiTorBoot.h"

#import <CFNetwork/CFNetwork.h>
#import <Network/Network.h>
#import <objc/runtime.h>

NSString *const NoroshiTorEnabledKey = @"noroshi.tor.enabled";
const uint16_t NoroshiTorSocksPort = 39050;

/** 今回の起動で道を敷いたか（+load のときに決まり、あとから変えない） */
static BOOL NoroshiTorActive = NO;

static void NoroshiTorApplyProxy(NSURLSessionConfiguration *configuration) {
  if (!NoroshiTorActive || configuration == nil) return;
  BOOL applied = NO;
  if (@available(iOS 17.0, *)) {
    nw_endpoint_t endpoint = nw_endpoint_create_host("127.0.0.1", "39050");
    nw_proxy_config_t proxy = endpoint != nil ? nw_proxy_config_create_socksv5(endpoint) : nil;
    if (proxy != nil) {
      // Tor につながらないとき、ふつうの道へ逃がさない
      nw_proxy_config_set_failover_allowed(proxy, false);
      nw_proxy_config_add_excluded_domain(proxy, "localhost");
      nw_proxy_config_add_excluded_domain(proxy, "127.0.0.1");
      nw_proxy_config_add_excluded_domain(proxy, "::1");
      configuration.proxyConfigurations = @[ proxy ];
      applied = YES;
    }
  }
  if (!applied) {
    configuration.connectionProxyDictionary = @{
      (id)kCFProxyTypeKey : (id)kCFProxyTypeSOCKS,
      (id)kCFStreamPropertySOCKSVersion : (id)kCFStreamSocketSOCKSVersion5,
      (id)kCFStreamPropertySOCKSProxyHost : @"127.0.0.1",
      (id)kCFStreamPropertySOCKSProxyPort : @(NoroshiTorSocksPort),
    };
  }
}

/** クラスメソッドの中身を差し替える。replacement は元の中身を受け取って、新しい中身（block の IMP）を返す */
static void NoroshiTorSwizzleClassMethod(Class cls, SEL sel, IMP (^replacement)(IMP original)) {
  Class meta = object_getClass(cls);
  Method method = class_getInstanceMethod(meta, sel);
  if (method == NULL) return;
  IMP original = method_getImplementation(method);
  IMP next = replacement(original);
  // 親のクラスから受け継いだメソッドなら、このクラスにだけ足す（親を書き換えない）
  if (!class_addMethod(meta, sel, next, method_getTypeEncoding(method))) {
    method_setImplementation(method, next);
  }
}

static NSURLSession *NoroshiTorSharedSession = nil;

@implementation NoroshiTorBoot

+ (void)load {
  @autoreleasepool {
    [self installIfEnabled];
  }
}

+ (void)installIfEnabled {
  // main より前なので、NSUserDefaults と同じ置き場（アプリの設定）を CFPreferences で直に読む
  Boolean valid = false;
  Boolean enabled = CFPreferencesGetAppBooleanValue((__bridge CFStringRef)NoroshiTorEnabledKey, kCFPreferencesCurrentApplication, &valid);
  if (!valid || !enabled) return;
  NoroshiTorActive = YES;

  Class configClass = [NSURLSessionConfiguration class];
  SEL configSels[] = { @selector(defaultSessionConfiguration), @selector(ephemeralSessionConfiguration) };
  for (size_t i = 0; i < sizeof(configSels) / sizeof(configSels[0]); i++) {
    SEL sel = configSels[i];
    NoroshiTorSwizzleClassMethod(configClass, sel, ^IMP(IMP original) {
      return imp_implementationWithBlock(^NSURLSessionConfiguration *(id receiver) {
        NSURLSessionConfiguration *configuration = ((NSURLSessionConfiguration * (*)(id, SEL))original)(receiver, sel);
        NoroshiTorApplyProxy(configuration);
        return configuration;
      });
    });
  }

  Class sessionClass = [NSURLSession class];
  SEL withConfig = @selector(sessionWithConfiguration:);
  NoroshiTorSwizzleClassMethod(sessionClass, withConfig, ^IMP(IMP original) {
    return imp_implementationWithBlock(^NSURLSession *(id receiver, NSURLSessionConfiguration *configuration) {
      NoroshiTorApplyProxy(configuration);
      return ((NSURLSession * (*)(id, SEL, NSURLSessionConfiguration *))original)(receiver, withConfig, configuration);
    });
  });
  SEL withDelegate = @selector(sessionWithConfiguration:delegate:delegateQueue:);
  NoroshiTorSwizzleClassMethod(sessionClass, withDelegate, ^IMP(IMP original) {
    return imp_implementationWithBlock(^NSURLSession *(id receiver, NSURLSessionConfiguration *configuration, id delegate, NSOperationQueue *queue) {
      NoroshiTorApplyProxy(configuration);
      return ((NSURLSession * (*)(id, SEL, NSURLSessionConfiguration *, id, NSOperationQueue *))original)(receiver, withDelegate, configuration, delegate, queue);
    });
  });

  // sharedSession は設定を変えられないので、Tor の設定で作った 1 つを代わりに返す
  NoroshiTorSwizzleClassMethod(sessionClass, @selector(sharedSession), ^IMP(IMP original) {
    (void)original;
    return imp_implementationWithBlock(^NSURLSession *(id receiver) {
      static dispatch_once_t once;
      dispatch_once(&once, ^{
        NSURLSessionConfiguration *configuration = [NSURLSessionConfiguration defaultSessionConfiguration];
        NoroshiTorApplyProxy(configuration);
        NoroshiTorSharedSession = [NSURLSession sessionWithConfiguration:configuration];
      });
      return NoroshiTorSharedSession;
    });
  });
}

+ (BOOL)isActiveThisLaunch {
  return NoroshiTorActive;
}

+ (BOOL)isEnabled {
  return [[NSUserDefaults standardUserDefaults] boolForKey:NoroshiTorEnabledKey];
}

+ (void)setEnabled:(BOOL)enabled {
  NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
  if (enabled) {
    [defaults setBool:YES forKey:NoroshiTorEnabledKey];
  } else {
    [defaults removeObjectForKey:NoroshiTorEnabledKey];
  }
  // 次の起動の +load が読む。アプリがすぐ閉じられても残るように、いま書く
  [defaults synchronize];
}

+ (void)applyProxyToConfiguration:(NSURLSessionConfiguration *)configuration {
  NoroshiTorApplyProxy(configuration);
}

@end
