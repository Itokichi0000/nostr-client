// Noroshi の Tor（iPhone）：tor を動かし、つながったかを見る（docs/notes/tor-native.md）。
// TORController の Swift での名前の付き方に頼らないよう、ObjC で書いて、Swift には簡単な形だけを見せる。
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

typedef NS_ENUM(NSInteger, NoroshiTorPhase) {
  NoroshiTorPhaseOff = 0,
  NoroshiTorPhaseStarting,
  NoroshiTorPhaseConnected,
  NoroshiTorPhaseFailed,
};

NS_SWIFT_NAME(NoroshiTorManager)
@interface NoroshiTorManager : NSObject

@property (class, nonatomic, readonly) NoroshiTorManager *shared;

/** tor を起こす。1 回の起動に 1 度だけ（TORThread はプロセスに 1 つしか作れない）。2 度目からは何もしない */
- (void)start NS_SWIFT_NAME(start());

/** いまのようす：phase（"off"・"starting"・"connected"・"failed"）・progress（0〜100 の NSNumber）・reason（NSString か NSNull） */
- (NSDictionary<NSString *, id> *)snapshot NS_SWIFT_NAME(snapshot());

/** ようすが変わったときに呼ぶ（どのスレッドからでも呼ばれる） */
@property (atomic, copy, nullable) void (^onChange)(void);

- (instancetype)init NS_UNAVAILABLE;

@end

NS_ASSUME_NONNULL_END
