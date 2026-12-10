// Noroshi の Tor（iPhone）：tor を動かし、つながったかを見る（docs/notes/tor-native.md）。
//
// - tor は TORThread（iCepa）で同じプロセスの中に動かす。SOCKS は 127.0.0.1:39050（NoroshiTorBoot と同じ番号）
// - データは Application Support/tor（持ち主だけが読める・iCloud のバックアップに入れない）
// - 操作の口（ControlPort）は 127.0.0.1 の空いている番号（auto）にして、番号を書いたファイル（controlport）を読む。
//   ControlSocket（UNIX ソケット）にしないのは、iPhone のアプリの場所が長く、sun_path（104 バイト）に収まらないことがあるため
//   （シミュレーターでは必ずはみ出す）。合言葉はクッキー（control_auth_cookie）
// - 進みは STATUS_CLIENT の BOOTSTRAP PROGRESS=n、つながったかは CIRCUIT_ESTABLISHED（PROGRESS=100 も同じ）
// - 180 秒たってもつながらなければ failed（timeout）。tor は止めない（あとでつながれば connected に戻す）
#import "NoroshiTorManager.h"
#import "NoroshiTorBoot.h"
#import "TORConfiguration.h"
#import "TORController.h"
#import "TORThread.h"

static const NSTimeInterval NoroshiTorBootstrapTimeout = 180;
/** 操作の口がひらくのを待つ回数（0.25 秒ごと。60 秒まで） */
static const NSInteger NoroshiTorControlAttempts = 240;

/** tor が終わった（設定の誤りなどで tor_run_main から戻った）ことを知らせる TORThread */
@interface NoroshiTorThread : TORThread
@property (atomic, copy, nullable) void (^onExit)(void);
@end

@implementation NoroshiTorThread

- (void)main {
  @autoreleasepool {
    [super main];
  }
  void (^onExit)(void) = self.onExit;
  if (onExit) onExit();
}

@end

/** 「NOTICE BOOTSTRAP PROGRESS=45 TAG=… SUMMARY="…"」の数（読めなければ -1） */
static NSInteger NoroshiTorProgressIn(NSString *text) {
  NSRange r = [text rangeOfString:@"PROGRESS="];
  if (r.location == NSNotFound) return -1;
  NSScanner *scanner = [NSScanner scannerWithString:[text substringFromIndex:NSMaxRange(r)]];
  NSInteger value = -1;
  return [scanner scanInteger:&value] ? value : -1;
}

@implementation NoroshiTorManager {
  dispatch_queue_t _queue;
  NoroshiTorPhase _phase;
  NSInteger _progress;
  NSString *_reason;
  BOOL _started;
  BOOL _exited;
  BOOL _authenticated;
  TORConfiguration *_configuration;
  NoroshiTorThread *_thread;
  TORController *_controller;
  id _statusObserver;
  dispatch_block_t _timeout;
}

+ (NoroshiTorManager *)shared {
  static NoroshiTorManager *shared;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    shared = [[NoroshiTorManager alloc] initPrivate];
  });
  return shared;
}

- (instancetype)initPrivate {
  self = [super init];
  if (!self) return nil;
  _queue = dispatch_queue_create("noroshi.tor.manager", DISPATCH_QUEUE_SERIAL);
  _phase = NoroshiTorPhaseOff;
  return self;
}

#pragma mark - ようす

static NSString *NoroshiTorPhaseName(NoroshiTorPhase phase) {
  switch (phase) {
    case NoroshiTorPhaseStarting:
      return @"starting";
    case NoroshiTorPhaseConnected:
      return @"connected";
    case NoroshiTorPhaseFailed:
      return @"failed";
    case NoroshiTorPhaseOff:
    default:
      return @"off";
  }
}

- (NSDictionary<NSString *, id> *)snapshot {
  __block NSDictionary *result;
  dispatch_sync(_queue, ^{
    result = @{
      @"phase" : NoroshiTorPhaseName(self->_phase),
      @"progress" : @(self->_progress),
      @"reason" : self->_reason ?: (id)[NSNull null],
    };
  });
  return result;
}

/** _queue の上で呼ぶ */
- (void)setPhase:(NoroshiTorPhase)phase progress:(NSInteger)progress reason:(nullable NSString *)reason {
  NSInteger clamped = MAX(0, MIN(100, progress));
  BOOL same = _phase == phase && _progress == clamped && ((_reason == nil && reason == nil) || [_reason isEqualToString:reason]);
  _phase = phase;
  _progress = clamped;
  _reason = [reason copy];
  if (same) return;
  void (^onChange)(void) = self.onChange;
  if (onChange) dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), onChange);
}

/** _queue の上で呼ぶ */
- (void)failWithReason:(NSString *)reason {
  [self setPhase:NoroshiTorPhaseFailed progress:_progress reason:reason];
}

#pragma mark - 起こす

- (void)start {
  dispatch_async(_queue, ^{
    if (self->_started) return;
    self->_started = YES;
    [self setPhase:NoroshiTorPhaseStarting progress:0 reason:nil];
    if (![self launch]) {
      [self failWithReason:@"spawn-failed"];
      return;
    }
    [self scheduleTimeout];
    [self connectControllerAttempt:0];
  });
}

/** _queue の上で呼ぶ。tor の糸を起こす */
- (BOOL)launch {
  NSFileManager *fm = NSFileManager.defaultManager;
  NSURL *support = [fm URLForDirectory:NSApplicationSupportDirectory inDomain:NSUserDomainMask appropriateForURL:nil create:YES error:nil];
  if (support == nil) return NO;
  NSURL *dir = [support URLByAppendingPathComponent:@"tor" isDirectory:YES];
  NSDictionary *privateDir = @{ NSFilePosixPermissions : @(0700) };
  if (![fm createDirectoryAtURL:dir withIntermediateDirectories:YES attributes:privateDir error:nil]) return NO;
  [fm setAttributes:privateDir ofItemAtPath:dir.path error:nil];
  [dir setResourceValue:@YES forKey:NSURLIsExcludedFromBackupKey error:nil];

  TORConfiguration *configuration = [TORConfiguration new];
  configuration.ignoreMissingTorrc = YES;
  configuration.cookieAuthentication = YES;
  configuration.autoControlPort = YES;
  configuration.clientOnly = YES;
  configuration.avoidDiskWrites = YES;
  configuration.dataDirectory = dir;
  [configuration.arguments addObjectsFromArray:@[
    @"--SocksPort", [NSString stringWithFormat:@"127.0.0.1:%u", (unsigned)NoroshiTorSocksPort],
  ]];
  // 前の起動の番号のファイルを読まないように、先に消す（tor が書き直す）
  NSURL *portFile = configuration.controlPortFile;
  if (portFile != nil) [fm removeItemAtURL:portFile error:nil];
  _configuration = configuration;

  NoroshiTorThread *thread = [[NoroshiTorThread alloc] initWithConfiguration:configuration];
  thread.onExit = ^{
    dispatch_async(self->_queue, ^{
      self->_exited = YES;
      if (self->_timeout) dispatch_block_cancel(self->_timeout);
      [self failWithReason:@"exited"];
    });
  };
  _thread = thread;
  [thread start];
  return YES;
}

/** _queue の上で呼ぶ */
- (void)scheduleTimeout {
  dispatch_block_t timeout = dispatch_block_create(0, ^{
    if (self->_phase != NoroshiTorPhaseConnected && !self->_exited) [self failWithReason:@"timeout"];
  });
  _timeout = timeout;
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(NoroshiTorBootstrapTimeout * NSEC_PER_SEC)), _queue, timeout);
}

/** 操作の口の番号（controlport の「PORT=127.0.0.1:NNNN」）。まだなければ 0 */
- (in_port_t)readControlPort {
  NSURL *file = _configuration.controlPortFile;
  if (file == nil) return 0;
  NSString *content = [NSString stringWithContentsOfURL:file encoding:NSUTF8StringEncoding error:nil];
  if (content == nil) return 0;
  NSString *line = [content stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  if (![line hasPrefix:@"PORT=127.0.0.1:"]) return 0;
  NSInteger port = [[line substringFromIndex:@"PORT=127.0.0.1:".length] integerValue];
  return port > 0 && port <= 65535 ? (in_port_t)port : 0;
}

/** _queue の上で呼ぶ。操作の口につないで、合言葉を渡す */
- (void)connectControllerAttempt:(NSInteger)attempt {
  if (_exited || _authenticated) return;
  if (attempt >= NoroshiTorControlAttempts) {
    [self failWithReason:@"spawn-failed"];
    return;
  }
  in_port_t port = [self readControlPort];
  NSData *cookie = _configuration.cookie;
  if (port == 0 || cookie.length == 0) {
    [self retryControllerAfter:attempt];
    return;
  }
  if (_controller == nil) {
    // init の中で 1 回つなぎにいく
    _controller = [[TORController alloc] initWithSocketHost:@"127.0.0.1" port:port];
  }
  if (!_controller.isConnected && ![_controller connect:nil]) {
    [self retryControllerAfter:attempt];
    return;
  }
  TORController *controller = _controller;
  [controller authenticateWithData:cookie completion:^(BOOL success, NSError *error) {
    dispatch_async(self->_queue, ^{
      if (!success) {
        [self failWithReason:@"spawn-failed"];
        return;
      }
      self->_authenticated = YES;
      [self watchController:controller];
    });
  }];
}

- (void)retryControllerAfter:(NSInteger)attempt {
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.25 * NSEC_PER_SEC)), _queue, ^{
    [self connectControllerAttempt:attempt + 1];
  });
}

/** _queue の上で呼ぶ。進みとつながりを見る */
- (void)watchController:(TORController *)controller {
  _statusObserver = [controller addObserverForStatusEvents:^BOOL(NSString *type, NSString *severity, NSString *action, NSDictionary<NSString *, NSString *> *arguments) {
    if (![type isEqualToString:@"STATUS_CLIENT"]) return NO;
    if ([action isEqualToString:@"BOOTSTRAP"]) {
      NSInteger progress = [arguments[@"PROGRESS"] integerValue];
      BOOL warn = [severity isEqualToString:@"WARN"] && [arguments[@"RECOMMENDATION"] isEqualToString:@"warn"];
      dispatch_async(self->_queue, ^{
        [self handleBootstrap:progress warn:warn];
      });
      return YES;
    }
    if ([action isEqualToString:@"CIRCUIT_ESTABLISHED"] || [action isEqualToString:@"CIRCUIT_NOT_ESTABLISHED"]) {
      BOOL established = [action isEqualToString:@"CIRCUIT_ESTABLISHED"];
      dispatch_async(self->_queue, ^{
        [self handleCircuit:established];
      });
      return YES;
    }
    return NO;
  }];
  [controller listenForEvents:@[ @"STATUS_CLIENT" ] completion:^(BOOL success, NSError *error) {
    if (success) return;
    dispatch_async(self->_queue, ^{
      [self failWithReason:@"bootstrap-error"];
    });
  }];
  // 見はじめる前に進んだ分を読む
  [controller getInfoForKeys:@[ @"status/bootstrap-phase", @"status/circuit-established" ] completion:^(NSArray<NSString *> *values) {
    if (values.count != 2) return;
    NSInteger progress = NoroshiTorProgressIn(values[0]);
    BOOL established = [values[1] isEqualToString:@"1"];
    dispatch_async(self->_queue, ^{
      if (established) {
        [self handleCircuit:YES];
      } else if (progress >= 0) {
        [self handleBootstrap:progress warn:NO];
      }
    });
  }];
}

/** _queue の上で呼ぶ */
- (void)handleBootstrap:(NSInteger)progress warn:(BOOL)warn {
  if (_exited || _phase == NoroshiTorPhaseConnected) return;
  if (progress >= 100) {
    [self handleCircuit:YES];
    return;
  }
  // 180 秒をこえて失敗にしたあとも、進んだ数だけは知らせる（つながれば connected に戻る）
  BOOL timedOut = _phase == NoroshiTorPhaseFailed && [_reason isEqualToString:@"timeout"];
  if (_phase == NoroshiTorPhaseFailed && !timedOut) return;
  NoroshiTorPhase phase = timedOut ? NoroshiTorPhaseFailed : NoroshiTorPhaseStarting;
  NSString *reason = timedOut ? @"timeout" : (warn ? @"bootstrap-error" : nil);
  [self setPhase:phase progress:MAX(_progress, progress) reason:reason];
}

/** _queue の上で呼ぶ */
- (void)handleCircuit:(BOOL)established {
  if (_exited) return;
  if (established) {
    if (_timeout) dispatch_block_cancel(_timeout);
    [self setPhase:NoroshiTorPhaseConnected progress:100 reason:nil];
    return;
  }
  // 回線が切れた（つながっていない）：つながるまで通さない
  if (_phase == NoroshiTorPhaseConnected) [self setPhase:NoroshiTorPhaseStarting progress:_progress reason:nil];
}

@end
