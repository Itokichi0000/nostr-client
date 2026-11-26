require 'json'
require 'digest'
require 'fileutils'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

# moq-ffi（https://github.com/moq-dev/moq、MIT / Apache-2.0）の iOS 版。
# 配布元の Swift Package（moq-dev/moq-swift-ffi）は静的ライブラリの xcframework なので、
# CocoaPods の spm_dependency（静的リンクだとリンクに失敗することがある）を使わず、
# pod install のときにここで取ってきて vendored_frameworks にする。
# 取ってきたものは、配布元が公開しているハッシュ（Package.swift の checksum）と合うときだけ使う。
# 版を上げるときは、下の 3 つ（版・2 つのハッシュ）を一緒に変え、Android（android/build.gradle）もそろえる。
moq_ffi_version = '0.4.28'
moq_xcframework_sha256 = '64fe4b1b22fb070ec22c702c006ab30ff6a5c7ca5b88481b542519d5d65a7a71'
moq_swift_sha256 = 'c283a6f66250ae8e82e471c36fc3241f0dbb1431348cf37c4622a688b68303fd'

vendor = File.join(__dir__, 'vendor')
stamp = File.join(vendor, "moq-ffi-#{moq_ffi_version}")
unless File.exist?(stamp)
  FileUtils.rm_rf(vendor)
  FileUtils.mkdir_p(vendor)
  zip = File.join(vendor, 'MoqFFI.xcframework.zip')
  swift = File.join(vendor, 'MoqFFIBindings.swift')
  fetch = lambda do |url, dest, sha|
    ok = system('curl', '-sSfL', '--retry', '3', '-o', dest, url)
    raise "[MoqAudio] #{url} を取ってこられませんでした" unless ok
    got = Digest::SHA256.file(dest).hexdigest
    unless got == sha
      FileUtils.rm_rf(vendor)
      raise "[MoqAudio] #{url} のハッシュが合いません（#{got}）。使いません"
    end
  end
  fetch.call("https://github.com/moq-dev/moq/releases/download/moq-ffi-v#{moq_ffi_version}/MoqFFI.xcframework.zip", zip, moq_xcframework_sha256)
  fetch.call("https://raw.githubusercontent.com/moq-dev/moq-swift-ffi/#{moq_ffi_version}/Sources/MoqFFI/Generated.swift", swift, moq_swift_sha256)
  raise '[MoqAudio] xcframework を開けませんでした' unless system('unzip', '-q', '-o', zip, '-d', vendor)
  # macOS の分も入っているが、CocoaPods は iPhone の分だけを組み込む
  FileUtils.rm_f(zip)
  File.write(stamp, moq_ffi_version)
end

Pod::Spec.new do |s|
  s.name           = 'MoqAudio'
  s.version        = package['version']
  s.summary        = package['description']
  s.description    = package['description']
  s.license        = package['license']
  s.author         = 'Noroshi'
  s.homepage       = 'https://github.com/moq-dev/moq'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/moq-dev/moq.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '*.swift', 'vendor/MoqFFIBindings.swift'
  s.vendored_frameworks = 'vendor/MoqFFI.xcframework'
  # Rust の静的ライブラリは、使っている C++ の部品のリンクを自分で持たない（配布元の Package.swift と同じ）
  s.libraries = 'c++'
  # 取ってきた Swift のつなぎ（MoqFFIBindings.swift）は、C の部品を `import moqFFI` で読む。
  # CocoaPods は xcframework の Headers を XCFrameworkIntermediates に写すが、Swift の探す場所には足さないので足す。
  # 取ってきた場所（vendor）を指すと、アプリの側で同じ modulemap が 2 か所に見えて「redefinition of module」になる
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule',
    'SWIFT_INCLUDE_PATHS' => '$(inherited) "${PODS_XCFRAMEWORKS_BUILD_DIR}/MoqAudio/Headers"',
    'EXCLUDED_ARCHS[sdk=iphonesimulator*]' => 'x86_64'
  }
  # moq-ffi には Intel の Mac のシミュレーター（x86_64）の分がない。アプリもシミュレーターでは x86_64 を作らない
  s.user_target_xcconfig = {
    'EXCLUDED_ARCHS[sdk=iphonesimulator*]' => 'x86_64'
  }
end
