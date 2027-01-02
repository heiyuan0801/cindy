import AsyncStorage from "@react-native-async-storage/async-storage";
import type { RemoteDesktopVideoSettings } from "@cindy/device-link";
import { useCallback, useEffect, useRef, useState } from "react";
import { openMo } from "@/config/openmo";

const AUDIO_KEY = "cindy.mobile.remote-desktop.audio.v1";
let writes: Promise<void> = Promise.resolve();

export function useVideoSettingsPreference(simulatorNoAudio: boolean) {
  const [settings, setSettings] = useState<RemoteDesktopVideoSettings>({
    fps: 30, quality: "auto", audio: !openMo && !simulatorNoAudio,
  });
  const [loaded, setLoaded] = useState(false);
  const current = useRef(settings);
  const edited = useRef(false);

  useEffect(() => {
    if (simulatorNoAudio) {
      setLoaded(true);
      return;
    }
    let active = true;
    void writes
      .then(() => AsyncStorage.getItem(AUDIO_KEY))
      .then((value) => {
        if (!active || edited.current || (value !== "true" && value !== "false")) return;
        current.current = { ...current.current, audio: value === "true" };
        setSettings(current.current);
      })
      .catch(() => undefined)
      .finally(() => { if (active) setLoaded(true); });
    return () => { active = false; };
  }, [simulatorNoAudio]);

  const update = useCallback((next: RemoteDesktopVideoSettings) => {
    const value = simulatorNoAudio ? { ...next, audio: false } : next;
    edited.current = true;
    if (!simulatorNoAudio && value.audio !== current.current.audio) {
      writes = writes
        .then(() => AsyncStorage.setItem(AUDIO_KEY, String(value.audio)))
        .catch(() => undefined);
    }
    current.current = value;
    setSettings(value);
  }, [simulatorNoAudio]);

  return [settings, update, loaded] as const;
}
