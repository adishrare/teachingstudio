import { BarChart3, BookOpen, Brain, Calculator, CircuitBoard, FlaskConical, LayoutGrid, Pencil } from "lucide-react";

const ICONS = { app: LayoutGrid, circuit: CircuitBoard, calculator: Calculator, flask: FlaskConical, chart: BarChart3, book: BookOpen, pencil: Pencil, brain: Brain };

export function AppIcon({ name, className = "h-6 w-6" }: { name: string; className?: string }) {
  const I = ICONS[name as keyof typeof ICONS] ?? LayoutGrid;
  return <I className={className} aria-hidden />;
}
