import { useId } from 'react';
import { useBranding } from '../lib/branding.js';

// Optically balanced 24x24 geometric stroke library (1.7px default stroke)
// Every existing icon key across PSCM E-Class is preserved and refined.
const ICONS = {
  home: (
    <>
      <path d="M3 10.5L12 3l9 7.5" />
      <path d="M5.5 9.5V19.5a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5V9.5" />
      <path d="M9.5 21v-6a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v6" />
    </>
  ),
  book: (
    <>
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
      <path d="M8.5 7h7" />
      <path d="M8.5 11h5" />
    </>
  ),
  bookOpen: (
    <>
      <path d="M2 5.5A2.5 2.5 0 0 1 4.5 3H10a2 2 0 0 1 2 2v15a2 2 0 0 0-2-2H4.5A2.5 2.5 0 0 1 2 15.5v-10z" />
      <path d="M22 5.5A2.5 2.5 0 0 0 19.5 3H14a2 2 0 0 0-2 2v15a2 2 0 0 1 2-2h5.5a2.5 2.5 0 0 0 2.5-2.5v-10z" />
    </>
  ),
  clipboard: (
    <>
      <rect x="8" y="2.5" width="8" height="4" rx="1.2" />
      <path d="M16 4.5h2a2 2 0 0 1 2 2V19a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 19V6.5a2 2 0 0 1 2-2h2" />
      <path d="M8.5 12h7" />
      <path d="M8.5 16h4.5" />
    </>
  ),
  quiz: (
    <>
      <rect x="3.5" y="3.5" width="17" height="17" rx="3" />
      <path d="M8.5 12.2l2.4 2.4 4.8-5.2" />
    </>
  ),
  chart: (
    <>
      <path d="M3.5 20h17" />
      <rect x="5" y="12" width="3.5" height="8" rx="1" />
      <rect x="10.25" y="5" width="3.5" height="15" rx="1" />
      <rect x="15.5" y="9" width="3.5" height="11" rx="1" />
    </>
  ),
  megaphone: (
    <>
      <path d="M3 10.5v3a1.5 1.5 0 0 0 1.5 1.5H7l8.5 4.2V4.8L7 9H4.5A1.5 1.5 0 0 0 3 10.5z" />
      <path d="M7.5 15l1.2 4.5" />
      <path d="M18.5 9a4 4 0 0 1 0 6" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" />
    </>
  ),
  users: (
    <>
      <circle cx="9.2" cy="8.2" r="3.4" />
      <path d="M2.5 20a6.7 6.7 0 0 1 13.4 0" />
      <path d="M16.2 4.9a3.2 3.2 0 0 1 0 6.3" />
      <path d="M21.5 20a5.8 5.8 0 0 0-4.2-5.6" />
    </>
  ),
  logout: (
    <>
      <path d="M14.5 4H18a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3.5" />
      <path d="M9.5 8l-4 4 4 4" />
      <path d="M5.5 12h10" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="M20.5 20.5l-4.2-4.2" />
    </>
  ),
  menu: (
    <>
      <path d="M4 6.5h16" />
      <path d="M4 12h16" />
      <path d="M4 17.5h12" />
    </>
  ),
  close: (
    <>
      <path d="M18 6L6 18" />
      <path d="M6 6l12 12" />
    </>
  ),
  plus: (
    <>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </>
  ),
  file: (
    <>
      <path d="M14 2.5H6.5A2 2 0 0 0 4.5 4.5v15a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8z" />
      <path d="M14 2.5V8h5.5" />
      <path d="M8.5 13h7" />
      <path d="M8.5 16.5h4.5" />
    </>
  ),
  video: (
    <>
      <rect x="2.5" y="5.5" width="13.5" height="13" rx="2.2" />
      <path d="M16 10.2l5.5-3.2v10L16 13.8" />
    </>
  ),
  link: (
    <>
      <path d="M10 13.5a4.2 4.2 0 0 0 6 .3l2.6-2.6a4.2 4.2 0 0 0-6-6L11 6.7" />
      <path d="M14 10.5a4.2 4.2 0 0 0-6-.3l-2.6 2.6a4.2 4.2 0 0 0 6 6L13 17.3" />
    </>
  ),
  upload: (
    <>
      <path d="M12 15.5V4" />
      <path d="M7.5 8.5L12 4l4.5 4.5" />
      <path d="M4 16.5V19a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19v-2.5" />
    </>
  ),
  download: (
    <>
      <path d="M12 4v11.5" />
      <path d="M7.5 11L12 15.5l4.5-4.5" />
      <path d="M4 16.5V19a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19v-2.5" />
    </>
  ),
  edit: (
    <>
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4L16.5 3.5z" />
      <path d="M14.5 5.5l3 3" />
    </>
  ),
  trash: (
    <>
      <path d="M3.5 6.5h17" />
      <path d="M8.5 6.5V4.2A1.2 1.2 0 0 1 9.7 3h4.6a1.2 1.2 0 0 1 1.2 1.2v2.3" />
      <path d="M6 6.5l1 13a2 2 0 0 0 2 1.8h6a2 2 0 0 0 2-1.8l1-13" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12.5" r="8.5" />
      <path d="M12 8v4.5l3 2" />
      <path d="M9.5 2h5" />
    </>
  ),
  check: <path d="M4.5 12.5l5 5 10-10.5" />,
  x: (
    <>
      <path d="M18 6L6 18" />
      <path d="M6 6l12 12" />
    </>
  ),
  chevronLeft: <path d="M15 6l-6 6 6 6" />,
  chevronRight: <path d="M9 6l6 6-6 6" />,
  chevronDown: <path d="M6 9l6 6 6-6" />,
  chevronUp: <path d="M18 15l-6-6-6 6" />,
  arrowUp: (
    <>
      <path d="M12 19V5" />
      <path d="M6.5 10.5L12 5l5.5 5.5" />
    </>
  ),
  arrowDown: (
    <>
      <path d="M12 5v14" />
      <path d="M6.5 13.5L12 19l5.5-5.5" />
    </>
  ),
  arrowRight: (
    <>
      <path d="M5 12h14" />
      <path d="M13.5 6.5L19 12l-5.5 5.5" />
    </>
  ),
  flag: (
    <>
      <path d="M5 21V4.5" />
      <path d="M5 4.5h12.5l-2.4 4.2 2.4 4.3H5" />
    </>
  ),
  key: (
    <>
      <circle cx="8.5" cy="9.5" r="4.2" />
      <path d="M11.6 12.6L20 21h-3.2v-2.8H14v-2.8l-2.4-2.8" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.66 0-1.25.4-1.51 1z" />
    </>
  ),
  eye: (
    <>
      <path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M17.94 17.94A10.1 10.1 0 0 1 12 19.5c-6.2 0-10-7.5-10-7.5a18.2 18.2 0 0 1 5.06-5.7" />
      <path d="M9.9 4.7A9.8 9.8 0 0 1 12 4.5c6.2 0 10 7.5 10 7.5a18.5 18.5 0 0 1-2.16 3.19" />
      <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
      <path d="M2 2l20 20" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="4.5" width="17" height="16.5" rx="2.5" />
      <path d="M3.5 9.5h17" />
      <path d="M8.5 2.5v4" />
      <path d="M15.5 2.5v4" />
    </>
  ),
  alert: (
    <>
      <path d="M10.3 3.8L2.2 18a1.9 1.9 0 0 0 1.7 2.8h16.2a1.9 1.9 0 0 0 1.7-2.8L13.7 3.8a1.9 1.9 0 0 0-3.4 0z" />
      <path d="M12 9.5v4.5" />
      <circle cx="12" cy="17.2" r="0.6" fill="currentColor" stroke="none" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9.2" />
      <path d="M12 16v-4.5" />
      <circle cx="12" cy="8.2" r="0.7" fill="currentColor" stroke="none" />
    </>
  ),
  layers: (
    <>
      <path d="M12 2.8L2.5 7.5 12 12.2l9.5-4.7L12 2.8z" />
      <path d="M2.5 12.2L12 16.9l9.5-4.7" />
      <path d="M2.5 16.8L12 21.5l9.5-4.7" />
    </>
  ),
  chat: (
    <>
      <path d="M20.5 11.8a7.8 7.8 0 0 1-.9 3.6 8 8 0 0 1-7.1 4.4 7.8 7.8 0 0 1-3.6-.9L3.5 20.5l1.6-5.2a7.8 7.8 0 0 1-.9-3.5A8 8 0 0 1 12.5 4h.5a7.8 7.8 0 0 1 7.5 7.8z" />
    </>
  ),
  refresh: (
    <>
      <path d="M20.5 4.5v5.2h-5.2" />
      <path d="M3.5 19.5v-5.2h5.2" />
      <path d="M5.4 9.5a7.8 7.8 0 0 1 12.8-2.8L20.5 9.7" />
      <path d="M18.6 14.5a7.8 7.8 0 0 1-12.8 2.8L3.5 14.3" />
    </>
  ),
  award: (
    <>
      <circle cx="12" cy="8.8" r="5.8" />
      <path d="M8.5 13.8L7.2 21l4.8-2.4L16.8 21l-1.3-7.2" />
    </>
  ),
  tag: (
    <>
      <path d="M20.3 13.1l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V4.5A1.5 1.5 0 0 1 4.5 3H13l7.3 7.3a2 2 0 0 1 0 2.8z" />
      <circle cx="7.8" cy="7.8" r="1.1" fill="currentColor" stroke="none" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="2.2" />
      <path d="M3.5 6.5L12 13l8.5-6.5" />
    </>
  ),
  inbox: (
    <>
      <path d="M3 13.2l2.8-8.2A1.5 1.5 0 0 1 7.2 4h9.6a1.5 1.5 0 0 1 1.4 1l2.8 8.2v5.3a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5v-5.3z" />
      <path d="M3 13.2h5.2l1.3 2.3h5l1.3-2.3H21" />
    </>
  ),
  shield: (
    <>
      <path d="M12 21.5s7.5-3.6 7.5-9.5V5.5L12 2.5 4.5 5.5V12c0 5.9 7.5 9.5 7.5 9.5z" />
      <path d="M9.2 12l2 2 4-4.2" />
    </>
  ),
  play: <path d="M6.5 4.8l12.5 7.2-12.5 7.2V4.8z" />,
  wifiOff: (
    <>
      <path d="M2 2l20 20" />
      <path d="M16.7 11.1a10.9 10.9 0 0 1 2.3 1.5" />
      <path d="M5 12.6a10.9 10.9 0 0 1 5.2-2.4" />
      <path d="M10.7 5.1A16 16 0 0 1 22.5 9" />
      <path d="M1.5 9a15.9 15.9 0 0 1 4.7-2.9" />
      <path d="M8.5 16.1a6 6 0 0 1 7 0" />
      <circle cx="12" cy="19.5" r="0.9" fill="currentColor" stroke="none" />
    </>
  ),
  camera: (
    <>
      <path d="M21.5 18.5a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h3.2l1.8-2.8h5l1.8 2.8h3.2a2 2 0 0 1 2 2v9z" />
      <circle cx="12" cy="13.5" r="3.5" />
    </>
  ),
  image: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.2" />
      <circle cx="8.8" cy="9.5" r="1.4" />
      <path d="M20.5 15.2l-4.8-4.8L5.5 19.5" />
    </>
  ),
  lock: (
    <>
      <rect x="4.5" y="10.5" width="15" height="10.5" rx="2.2" />
      <path d="M7.5 10.5V7.5a4.5 4.5 0 0 1 9 0v3" />
    </>
  ),
  printer: (
    <>
      <path d="M6.5 9V3.5h11V9" />
      <path d="M6.5 17.5H4.5a2 2 0 0 1-2-2v-4.5a2 2 0 0 1 2-2h15a2 2 0 0 1 2 2v4.5a2 2 0 0 1-2 2h-2" />
      <rect x="6.5" y="14" width="11" height="7" rx="1" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6" />
    </>
  ),
  moon: <path d="M20.5 13.2A8.5 8.5 0 1 1 10.8 3.5a6.8 6.8 0 0 0 9.7 9.7z" />,
  graduation: (
    <>
      <path d="M22 9.5L12 4.5 2 9.5l10 5 10-5z" />
      <path d="M6 11.8v4.8c0 1.8 2.7 3.2 6 3.2s6-1.4 6-3.2v-4.8" />
      <path d="M22 9.5v6" />
    </>
  ),
  filter: <path d="M3 4.5h18l-7 8.4v6.2l-4 1.8v-8L3 4.5z" />,
  code: (
    <>
      <path d="M16 17.5L21 12l-5-5.5" />
      <path d="M8 6.5L3 12l5 5.5" />
      <path d="M13.8 4.8l-3.6 14.4" />
    </>
  ),
  'map-pin': (
    <>
      <path d="M20 10c0 6.5-8 11.8-8 11.8S4 16.5 4 10a8 8 0 0 1 16 0z" />
      <circle cx="12" cy="10" r="2.6" />
    </>
  ),
  sparkles: (
    <>
      <path d="M12 3l1.7 4.3L18 9l-4.3 1.7L12 15l-1.7-4.3L6 9l4.3-1.7L12 3z" />
      <path d="M18.8 14.8l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2z" />
    </>
  ),
  copy: (
    <>
      <rect x="8.5" y="8.5" width="12" height="12" rx="2" />
      <path d="M5.5 15.5h-1a1.5 1.5 0 0 1-1.5-1.5V4.5A1.5 1.5 0 0 1 4.5 3H14a1.5 1.5 0 0 1 1.5 1.5v1" />
    </>
  ),
  activity: <path d="M21.5 12h-4l-3 8.5L9.5 3.5 6.5 12h-4" />,
  pin: (
    <>
      <path d="M12 16.8V22" />
      <path d="M9 10.6a2 2 0 0 1-1.1 1.8l-1.8.9a2 2 0 0 0-1.1 1.8v.7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.7a2 2 0 0 0-1.1-1.8l-1.8-.9a2 2 0 0 1-1.1-1.8V7a1 1 0 0 1 1-1 1 1 0 0 0 1-1V4a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v1a1 1 0 0 0 1 1 1 1 0 0 1 1 1v3.6z" />
    </>
  ),
  bell: (
    <>
      <path d="M18 8.5a6 6 0 0 0-12 0c0 6.5-2.8 8.5-2.8 8.5h17.6S18 15 18 8.5z" />
      <path d="M13.8 20.5a2 2 0 0 1-3.6 0" />
    </>
  ),
  bookmark: <path d="M6 3.5h12a1.2 1.2 0 0 1 1.2 1.2v16.8l-7.2-4.2-7.2 4.2V4.7A1.2 1.2 0 0 1 6 3.5z" />,
  calculator: (
    <>
      <rect x="4" y="2.8" width="16" height="18.4" rx="2.2" />
      <path d="M7.5 6.8h9" />
      <path d="M7.5 11.5h2M11 11.5h2M14.5 11.5h2M7.5 15.8h2M11 15.8h2M14.5 15.8h2" />
    </>
  ),
  grid: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
    </>
  ),
  flask: (
    <>
      <path d="M9 3h6" />
      <path d="M10 3v5.4L4.7 18.6A1.8 1.8 0 0 0 6.3 21h11.4a1.8 1.8 0 0 0 1.6-2.4L14 8.4V3" />
      <path d="M7.4 14.5h9.2" />
    </>
  ),
  compass: (
    <>
      <circle cx="12" cy="12" r="9.2" />
      <polygon points="15.8 8.2 13.8 13.8 8.2 15.8 10.2 10.2 15.8 8.2" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="9.2" />
      <path d="M2.8 12h18.4" />
      <path d="M12 2.8a14 14 0 0 1 0 18.4 14 14 0 0 1 0-18.4z" />
    </>
  ),
};

export function BrandMark({ size = 36 }) {
  const [brand] = useBranding();
  const gradId = useId();
  const brassId = useId();

  if (brand.logoDataUrl) {
    return (
      <img
        src={brand.logoDataUrl}
        alt={brand.portalName}
        width={size}
        height={size}
        style={{
          width: size,
          height: size,
          objectFit: 'contain',
          flexShrink: 0,
          display: 'block',
          borderRadius: Math.round(size * 0.24),
          background: '#fff',
          padding: Math.max(2, Math.round(size * 0.08)),
          boxShadow: '0 2px 10px rgba(0,0,0,0.28)',
          border: '1px solid rgba(212, 164, 70, 0.35)',
        }}
      />
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden="true"
      style={{
        flexShrink: 0,
        display: 'block',
        borderRadius: Math.round(size * 0.24),
        boxShadow: '0 4px 14px rgba(0, 0, 0, 0.32)',
      }}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#92223E" />
          <stop offset="60%" stopColor="#6E172E" />
          <stop offset="100%" stopColor="#3C0B18" />
        </linearGradient>
        <linearGradient id={brassId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#EED089" />
          <stop offset="100%" stopColor="#B38A3C" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill={`url(#${gradId})`} />
      <rect
        x="3"
        y="3"
        width="58"
        height="58"
        rx="12.5"
        fill="none"
        stroke={`url(#${brassId})`}
        strokeOpacity="0.62"
        strokeWidth="1.4"
      />
      {/* Architectural serif-inspired P monogram */}
      <path
        d="M19.5 45V19h11.2c5.6 0 9.1 3.2 9.1 8.1 0 5-3.5 8.2-9.1 8.2H25V45h-5.5zm5.5-14h5.3c2.5 0 4-1.4 4-3.9 0-2.4-1.5-3.8-4-3.8H25V31z"
        fill="#FAF8F5"
      />
      {/* Maritime compass-route brass accent */}
      <path d="M44.5 21v12.5" stroke={`url(#${brassId})`} strokeWidth="2.2" strokeLinecap="round" opacity="0.85" />
      <circle cx="44.5" cy="40.5" r="4.3" fill={`url(#${brassId})`} />
      <circle cx="44.5" cy="40.5" r="1.5" fill="#3C0B18" />
    </svg>
  );
}

export default function Icon({ name, size = 18, strokeWidth = 1.75, className, style }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      style={style}
    >
      {ICONS[name] || ICONS.file}
    </svg>
  );
}
