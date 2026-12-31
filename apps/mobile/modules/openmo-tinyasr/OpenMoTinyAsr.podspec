require 'digest'

Pod::Spec.new do |s|
  s.name = 'OpenMoTinyAsr'
  s.version = '0.1.0'
  s.summary = 'Local speech recognition for OpenMo'
  s.homepage = 'https://openmo.dev'
  s.license = { :type => 'Apache-2.0', :file => 'vendor/LICENSE' }
  s.author = 'OpenMo'
  s.source = { :git => 'https://github.com/heiyuan0801/cindy.git' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = 'ios/*.{h,swift,cpp}'
  s.public_header_files = 'ios/OurTinyAsr.h'
  digest = Digest::SHA256.file(File.join(__dir__, 'vendor', 'tinyasr-src.tar.gz')).hexdigest
  s.vendored_frameworks = "dist/#{digest}/TinyASR.xcframework"
  s.libraries = 'c++', 'z'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'CLANG_CXX_LANGUAGE_STANDARD' => 'c++17' }
end
