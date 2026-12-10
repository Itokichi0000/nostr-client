require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

# Noroshi の Tor（iPhone）。docs/notes/tor-native.md
# - tor の本体：vendor/tor.xcframework（iCepa/Tor.framework 409.17.1 のリリース。prebuild のときに plugins/withTorFramework.js が置く）
# - TorCore/：iCepa/Tor.framework の ObjC（MIT、TorCore/LICENSE-iCepa.txt）
# - NoroshiTorBoot.m：起動のいちばん初めに、URLSession の設定に Tor の SOCKS を付ける
# - *.swift：Tor を動かす（TorManager）・JS の窓口（NoroshiTorModule）・WebSocket の橋渡し
Pod::Spec.new do |s|
  s.name           = 'NoroshiTor'
  s.version        = package['version']
  s.summary        = package['description']
  s.description    = package['description']
  s.license        = package['license']
  s.author         = 'Noroshi'
  s.homepage       = 'https://github.com/iCepa/Tor.framework'
  s.platforms      = {
    :ios => '16.4'
  }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/iCepa/Tor.framework.git' } # ローカルの部品なので使われない
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  unless File.exist?(File.join(__dir__, 'vendor', 'tor.xcframework', 'Info.plist'))
    raise '[NoroshiTor] vendor/tor.xcframework がありません。npx expo prebuild（plugins/withTorFramework.js）か node plugins/withTorFramework.js で置いてください'
  end

  # vendor/ の中の見出し（tor の Headers）を自分のソースに入れない
  s.source_files = ['*.{h,m,swift}', 'TorCore/*.m', 'TorCore/include/*.h']
  s.public_header_files = [
    'NoroshiTorBoot.h',
    'NoroshiTorManager.h',
    'TorCore/include/TORController.h',
    'TorCore/include/TORConfiguration.h',
    'TorCore/include/TORThread.h',
    'TorCore/include/TORCircuit.h',
    'TorCore/include/TORNode.h',
  ]
  s.private_header_files = [
    'TorCore/include/TORControlCommand.h',
    'TorCore/include/TORControlReplyCode.h',
    'TorCore/include/NSCharacterSet+PredefinedSets.h',
  ]

  s.vendored_frameworks = 'vendor/tor.xcframework'
  # tor.xcframework は zlib を使う（iCepa の Package.swift の linkedLibrary("z") と同じ）
  s.libraries = 'z'
  s.frameworks = 'Network', 'CFNetwork'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule',
    # TORThread.m の #import "feature/api/tor_api.h" だけが使う（引用の形だけを探す道。<> の探し先には入れない）
    'USER_HEADER_SEARCH_PATHS[sdk=iphoneos*]' => '$(inherited) "${PODS_TARGET_SRCROOT}/vendor/tor.xcframework/ios-arm64/Headers"',
    'USER_HEADER_SEARCH_PATHS[sdk=iphonesimulator*]' => '$(inherited) "${PODS_TARGET_SRCROOT}/vendor/tor.xcframework/ios-arm64_x86_64-simulator/Headers"',
  }
end
