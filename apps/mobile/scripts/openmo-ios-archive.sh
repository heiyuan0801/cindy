set -euo pipefail
umask 077
: "${RUNNER_TEMP:?}" "${GITHUB_WORKSPACE:?}" "${OPENMO_MOBILE_VERSION:?}"
[[ "$GITHUB_ACTIONS" == true && "$RUNNER_OS" == macOS ]]
[[ "$IOS_SIGNING" == release || "$IOS_SIGNING" == unsigned-check ]]
export IOS_WORK
IOS_WORK="$(mktemp -d "$RUNNER_TEMP/openmo-ios.XXXXXXXX")"
keychain="$IOS_WORK/signing.keychain-db"
original=()
cleanup() {
  set +e
  if (( ${#original[@]} )); then security list-keychains -d user -s "${original[@]}"; fi
  if [[ -f "$keychain" ]]; then security delete-keychain "$keychain"; fi
  if [[ -f "$IOS_WORK/installed-profiles" ]]; then
    while IFS= read -r profile; do
      if [[ "$profile" == "$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles/"*.mobileprovision ]]; then
        rm -f -- "$profile"
      fi
    done < "$IOS_WORK/installed-profiles"
  fi
  rm -rf -- "$IOS_WORK"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
archive_args=(archive)
if [[ "$IOS_SIGNING" == release ]]; then
  while IFS= read -r entry; do
    [[ -z "$entry" ]] || original+=("$entry")
  done < <(security list-keychains -d user | sed -E 's/^ *"//;s/" *$//')
  (( ${#original[@]} > 0 ))
  password="$(openssl rand -hex 32)"
  security create-keychain -p "$password" "$keychain"
  security set-keychain-settings -lut 14400 "$keychain"
  security unlock-keychain -p "$password" "$keychain"
  security list-keychains -d user -s "$keychain" "${original[@]}"
  printf '%s' "$OPENMO_IOS_CERT_P12_BASE64" | tr -d '[:space:]' | /usr/bin/base64 -D > "$IOS_WORK/distribution.p12"
  security import "$IOS_WORK/distribution.p12" -k "$keychain" -P "$OPENMO_IOS_CERT_PASSWORD" \
    -T /usr/bin/codesign -T /usr/bin/security >/dev/null
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" >/dev/null
  unset password
  rm -f -- "$IOS_WORK/distribution.p12"
else
  archive_args=(CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO archive)
fi
unset OPENMO_IOS_CERT_P12_BASE64 OPENMO_IOS_CERT_PASSWORD
node scripts/openmo-ios.mjs configure
unset OPENMO_IOS_PROVISIONING_PROFILES_JSON
archive="$IOS_WORK/OpenMo.xcarchive"
xcodebuild -workspace ios/OpenMo.xcworkspace -scheme OpenMo -configuration Release \
  -destination 'generic/platform=iOS' -derivedDataPath "$IOS_WORK/DerivedData" \
  -archivePath "$archive" -quiet SWIFT_ENABLE_EXPLICIT_MODULES=NO CLANG_ENABLE_EXPLICIT_MODULES=NO \
  CURRENT_PROJECT_VERSION="$OPENMO_MOBILE_BUILD" MARKETING_VERSION="$OPENMO_MOBILE_VERSION" \
  "${archive_args[@]}"
node scripts/openmo-ios.mjs verify-archive "$archive/Products/Applications"
if [[ "$IOS_SIGNING" != release ]]; then
  echo "Unsigned archive checked. IPA export and upload are disabled." >> "$GITHUB_STEP_SUMMARY"
  exit 0
fi
xcodebuild -exportArchive -archivePath "$archive" -exportOptionsPlist "$IOS_WORK/ExportOptions.plist" \
  -exportPath "$IOS_WORK/export" -quiet
files=("$IOS_WORK/export/"*.ipa)
[[ ${#files[@]} == 1 && -f "${files[0]}" ]]
ditto -x -k "${files[0]}" "$IOS_WORK/expanded"
node scripts/openmo-ios.mjs verify-ipa "$IOS_WORK/expanded/Payload"
out="$GITHUB_WORKSPACE/ipas"
mkdir -p "$out"
cp "${files[0]}" "$out/OpenMo-$OPENMO_MOBILE_VERSION-ios-release.ipa"
(cd "$out" && shasum -a 256 *.ipa > SHA256SUMS-ios.txt)
