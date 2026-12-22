/** Line drawings on a 24-unit grid; an unknown building type gets a plain office block. */
const PATHS: Record<string, string> = {
  house: 'M3 11.5 12 4l9 7.5M5.5 9.5V20h13V9.5M10 20v-5.5h4V20',
  park: 'M12 21v-9M12 16.5l3-3M12 15l-2.5-2.5M7.5 16a4.5 4.5 0 0 1-1.6-8.7 6.2 6.2 0 0 1 12.2 0 4.5 4.5 0 0 1-1.6 8.7M6 21h12',
  school: 'M2.5 20v-8H8M21.5 20v-8H16M8 20V9.5L12 7l4 2.5V20M2 20h20M12 7V2.5h4v2.5h-4M10.5 20v-4h3v4M5.2 15v1.5M18.8 15v1.5',
  library: 'M4 4h4v16H4zM8 7h4v13H8zM12.6 6.2l3.8-1 3.9 14-3.8 1zM4 8h4M8 16.5h4M2.5 20h19',
};
const OFFICE = 'M6 20V4h12v16M3.5 20h17M9.5 8h1M13.5 8h1M9.5 12h1M13.5 12h1M10.5 20v-4h3v4';

export function BuildingIcon({ type }: { type: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="qm-city-icon">
      <path d={PATHS[type] ?? OFFICE} />
    </svg>
  );
}
