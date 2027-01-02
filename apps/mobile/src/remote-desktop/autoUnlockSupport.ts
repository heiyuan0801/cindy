import { openMo } from "@/config/openmo";
import { Platform } from "react-native";
import { remoteCredentials } from "../../modules/cindy-remote-credentials/src";

function phoneSupportsAutoUnlock(): boolean {
  if (openMo) return false;
  if (Platform.OS === "ios") return true;
  const native = remoteCredentials as {
    localUnlockIdentity?: unknown;
    beginUnlock?: unknown;
  } | null;
  return (
    Platform.OS === "android" &&
    native?.localUnlockIdentity === true &&
    typeof native.beginUnlock === "function"
  );
}

export function biometricVerificationLabelKey() {
  return Platform.OS === "ios"
    ? "remoteDesktop.faceIdVerification"
    : "remoteDesktop.biometricVerification";
}

export function supportsAutoUnlock(hostPlatform: string | undefined) {
  return (
    phoneSupportsAutoUnlock() &&
    (hostPlatform === "darwin" || hostPlatform === "linux")
  );
}
