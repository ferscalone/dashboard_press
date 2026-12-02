export const INSTALLATION = location.pathname.split("/")[1] || "press";

export const FIRMWARE = {
  targetKg: 2.0, // TARGET_LOAD_CENTER_KG
  rangeMinKg: 1.8, // TARGET_LOAD_MIN_KG
  rangeMaxKg: 2.2, // TARGET_LOAD_MAX_KG
  encoderHomeAbsDeg: 106.0, // логический ноль находится около этого абсолютного угла AS5600
} as const;

export const httpBase = () => "/" + INSTALLATION + "/device";
export const wsUrl = () => {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  return protocol + "//" + location.host + httpBase() + "/ws";
};
