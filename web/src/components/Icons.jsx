const P = {
  play: <path d="M7 4.5v15l13-7.5z" />,
  pause: <path d="M6 4h4.5v16H6zM13.5 4H18v16h-4.5z" />,
  prev: <path d="M5 5h2.5v14H5zM20 5v14L8.5 12z" />,
  next: <path d="M16.5 5H19v14h-2.5zM4 5v14l11.5-7z" />,
  shuffle: (
    <path d="M16 3h5v5l-1.8-1.8-4.1 4.1-1.4-1.4 4.1-4.1zM3 5.6 4.4 4.2l15.4 15.4V16H21v5h-5v-1.2h3.4zM3 19.4l5.6-5.6 1.4 1.4-5.6 5.6z" />
  ),
  star: <path d="m12 3.5 2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 17l-5.4 3 1.2-6-4.5-4.2 6.1-.7zm0 4.6-1.3 2.9-3.1.3 2.3 2.1-.6 3.1 2.7-1.6 2.7 1.6-.6-3.1 2.3-2.1-3.1-.3z" />,
  starFull: <path d="m12 3.5 2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 17l-5.4 3 1.2-6-4.5-4.2 6.1-.7z" />,
  volume: <path d="M4 9h4l5-4.5v15L8 15H4zM16 8.5a5 5 0 0 1 0 7l-1.4-1.4a3 3 0 0 0 0-4.2zM18.4 6a8.5 8.5 0 0 1 0 12L17 16.6a6.5 6.5 0 0 0 0-9.2z" />,
  muted: <path d="M4 9h4l5-4.5v15L8 15H4zM15.6 9 18 11.4 20.4 9l1.1 1.1-2.4 2.4 2.4 2.4-1.1 1.1-2.4-2.4-2.4 2.4-1.1-1.1 2.4-2.4-2.4-2.4z" />,
  full: <path d="M4 4h6v2H6v4H4zM14 4h6v6h-2V6h-4zM4 14h2v4h4v2H4zM18 14h2v6h-6v-2h4z" />,
  fx: (
    <path d="M3 5h18v14H3zm2 2v10h14V7zm1 2h12v1H6zm0 3h12v1H6zm0 3h12v1H6z" />
  ),
  search: <path d="M10 3a7 7 0 0 1 5.6 11.2l5 5-1.4 1.4-5-5A7 7 0 1 1 10 3m0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10" />,
  close: <path d="m6.4 5 5.6 5.6L17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4z" />,
  wheel: <path d="M4 4h16v3H4zM2 10.5h20v3H2zM4 17h16v3H4z" />,
  list: <path d="M3 4h18v3H3zm0 6.5h18v3H3zM3 17h18v3H3z" />,
};

export function Icon({ name, size = 22 }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      {P[name]}
    </svg>
  );
}
