Pod::Spec.new do |s|
  s.name         = 'BmsShopTrust'
  s.version      = '1.0.0'
  s.summary      = 'Shop CA pinning for BMS POS+ registers paired with a LAN shop server.'
  s.description  = 'Validates a pinned shop server against its shop CA for React Native HTTP and WebSocket traffic.'
  s.homepage     = 'https://github.com/Base2526/bms'
  s.license      = { :type => 'Proprietary', :text => 'Part of BMS POS+.' }
  s.authors      = 'BMS POS+'
  s.platforms    = { :ios => min_ios_version_supported }
  s.source       = { :path => '.' }
  s.source_files = '*.{h,m}'
  s.frameworks   = 'Security'
  # React Native's own helper: React-Core plus the prebuilt third-party headers (SocketRocket).
  install_modules_dependencies(s)
end
