/**
 * The teacher's own, continuing career record. These attributes belong to the teacher, never to a semester or a subject.
 * Add a new group here (invited lectures, government or consultancy projects) when its panel is built.
 */
import type { FdpKind } from "./fdp";

export interface AttributeItem { id: string; label: string; fdp?: FdpKind }
export interface AttributeGroup { id: string; label: string; items: AttributeItem[] }

export const ATTRIBUTE_GROUPS: AttributeGroup[] = [
  {
    id: "fdp",
    label: "Faculty Development Programmes",
    items: [
      { id: "fdp-participation", label: "Participation", fdp: "participation" },
      { id: "fdp-speaker", label: "Speaker", fdp: "speaker" },
      { id: "fdp-organized", label: "Organized", fdp: "organized" },
    ],
  },
];
export const firstAttribute = ATTRIBUTE_GROUPS[0]!.items[0]!.id;
export const findAttribute = (id: string | null) => ATTRIBUTE_GROUPS.flatMap((g) => g.items).find((i) => i.id === id);
