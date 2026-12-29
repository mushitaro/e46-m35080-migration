export { CableError } from './port';
export type { CableErrorCode, CableKind, CableObserver, CablePort, LineSettings } from './port';
export { WebSerialCable, type WebSerialCableOptions } from './webSerialCable';
export { WebUsbFtdiCable, type WebUsbFtdiCableOptions } from './webUsbFtdiCable';
export { FTDI_VENDOR_ID } from './ftdiChip';
export { cableSupport, chooseCable, createCable, type CableSupport } from './chooseCable';
export type { SerialLike, SerialPortLike } from './browserSerial';
export type { UsbDeviceLike, UsbInterfaceLike, UsbLike, UsbStatus } from './browserUsb';
