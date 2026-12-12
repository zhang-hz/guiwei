import { createContext, useContext, useMemo, type ReactNode } from "react";
import {
  profileForDevice,
  type DeviceKind,
  type DeviceProfile,
} from "./device";

export interface PlatformState {
  kind: DeviceKind;
  profile: DeviceProfile;
  isPhone: boolean;
  isTablet: boolean;
  isLandscape: boolean;
  isPortrait: boolean;
  /** 宽屏壳层：iPad 两端；PC 工作台由自己的布局承担 */
  isWide: boolean;
}

const PlatformContext = createContext<PlatformState | null>(null);

export function PlatformProvider({ kind, children }: { kind: DeviceKind; children: ReactNode }) {
  const value = useMemo<PlatformState>(() => {
    const profile = profileForDevice(kind);
    return {
      kind,
      profile,
      isPhone: profile === "phone",
      isTablet: profile !== "phone",
      isLandscape: profile === "tablet-landscape",
      isPortrait: profile === "tablet-portrait",
      isWide: profile !== "phone",
    };
  }, [kind]);
  return <PlatformContext.Provider value={value}>{children}</PlatformContext.Provider>;
}

export function usePlatform(): PlatformState {
  const value = useContext(PlatformContext);
  if (!value) {
    throw new Error("usePlatform 必须在 PlatformProvider 内使用");
  }
  return value;
}
