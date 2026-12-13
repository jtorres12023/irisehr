export const activityCategories = {
  all: "All activity",
  changes: "Changes",
  reviews: "Reviews",
  access: "Access",
} as const;
export type ActivityCategory = keyof typeof activityCategories;
export type UpdateStamp = { at: string; name: string };
export type ActivityItem = {
  id: string;
  action: string;
  actor: string;
  at: string;
  category: string;
  record: string;
  href?: string;
  changes: { label: string; before: string; after: string }[];
};
export type ActivityPage = { items: ActivityItem[]; nextCursor: string | null };
