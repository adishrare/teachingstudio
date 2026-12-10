/** Boards and pens for the presenter: a coloured screen to write on, and a few coloured pens. */
export interface BoardDef {
  id: string;
  label: string;
  color: string;
  /** Dark boards start with a white pen, light boards with a dark blue one. */
  dark: boolean;
}

export const BOARDS: BoardDef[] = [
  { id: "black", label: "Blackboard", color: "#121212", dark: true },
  { id: "green", label: "Green board", color: "#1f4d3a", dark: true },
  { id: "blue", label: "Blue board", color: "#1d3557", dark: true },
  { id: "white", label: "Whiteboard", color: "#ffffff", dark: false },
  { id: "cream", label: "Cream board", color: "#f6efd8", dark: false },
];

export interface PenDef {
  id: string;
  label: string;
  color: string;
}

export const PENS: PenDef[] = [
  { id: "red", label: "Red", color: "#ef4444" },
  { id: "green", label: "Green", color: "#22c55e" },
  { id: "blue", label: "Blue", color: "#3b82f6" },
  { id: "yellow", label: "Yellow", color: "#facc15" },
  { id: "white", label: "White", color: "#ffffff" },
  { id: "black", label: "Black", color: "#111111" },
];

export const SIZES = [
  { id: "s", label: "Thin", px: 3 },
  { id: "m", label: "Medium", px: 6 },
  { id: "l", label: "Thick", px: 12 },
] as const;

export const boardById = (id: string | null) => BOARDS.find((b) => b.id === id) ?? null;

/** The pen to start with on a board: white chalk on a dark board, dark blue on a light one. */
export const defaultPen = (b: BoardDef) => (b.dark ? "white" : "blue");

export interface Stroke {
  color: string;
  /** Pen width in pixels at a 1000-px-wide screen; scaled to the screen. */
  size: number;
  erase: boolean;
  /** Points as fractions of the drawing area, [x, y]. */
  pts: [number, number][];
}
