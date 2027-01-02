Pod::Spec.new do |s|
  s.name = 'OpenMoCrashKit'
  s.version = '0.1.0'
  s.summary = 'Numeric summaries of iOS crash diagnostics for OpenMo'
  s.homepage = 'https://openmo.dev'
  s.license = { :type => 'Apache-2.0' }
  s.author = 'OpenMo'
  s.source = { git: 'https://github.com/heiyuan0801/cindy.git' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'MetricKit'
  s.source_files = '**/*.swift'
end
