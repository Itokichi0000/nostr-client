require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

# Noroshi の Apple Watch とのやり取り（iPhone）。docs/watch-app.md
# - NoroshiWatchSession.swift：WCSession を持つ。一覧を渡し、頼みを UserDefaults に預かる
# - NoroshiWatchModule.swift：JS の窓口（requireOptionalNativeModule("NoroshiWatch")）
# - NoroshiWatchAppDelegate.swift：起動したら WCSession を動かす（頼みを取りこぼさないため）
Pod::Spec.new do |s|
  s.name           = 'NoroshiWatch'
  s.version        = package['version']
  s.summary        = package['description']
  s.description    = package['description']
  s.license        = package['license']
  s.author         = 'Noroshi'
  s.homepage       = 'https://github.com/Itokichi0000/nostr-client'
  s.platforms      = {
    :ios => '16.4'
  }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/Itokichi0000/nostr-client.git' } # ローカルの部品なので使われない
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'WatchConnectivity'

  s.source_files = '*.swift'
end
