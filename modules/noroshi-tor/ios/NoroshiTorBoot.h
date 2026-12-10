// Noroshi の Tor（iPhone）：起動のいちばん初めに Tor の道を敷く（docs/notes/tor-native.md）。
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/** 本人が Tor をオンにしたかの印（NSUserDefaults の bool） */
FOUNDATION_EXPORT NSString *const NoroshiTorEnabledKey;
/** Tor の SOCKS の番号（127.0.0.1 だけで待つ）。決めた番号なので、Tor が動く前の通信はつながらずに失敗する（閉じたほうに倒す） */
FOUNDATION_EXPORT const uint16_t NoroshiTorSocksPort;

NS_SWIFT_NAME(NoroshiTorBoot)
@interface NoroshiTorBoot : NSObject

/** 今回の起動で Tor の道を敷いたか（+load のときに印がオンだったか）。起動のあいだ変わらない */
+ (BOOL)isActiveThisLaunch NS_SWIFT_NAME(isActiveThisLaunch());

/** 本人の印（いまの値） */
+ (BOOL)isEnabled NS_SWIFT_NAME(isEnabled());
+ (void)setEnabled:(BOOL)enabled NS_SWIFT_NAME(setEnabled(_:));

/** 設定に Tor の SOCKS を付ける（今回の起動で道を敷いたときだけ。敷いていなければ何もしない） */
+ (void)applyProxyToConfiguration:(NSURLSessionConfiguration *)configuration NS_SWIFT_NAME(applyProxy(to:));

@end

NS_ASSUME_NONNULL_END
