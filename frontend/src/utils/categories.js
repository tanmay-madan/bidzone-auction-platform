// Mirrors the backend's CATEGORIES list.
export const CATEGORIES = [
  { value: "electronics", label: "Electronics" },
  { value: "collectibles", label: "Collectibles" },
  { value: "fashion", label: "Fashion" },
  { value: "art", label: "Art" },
  { value: "home", label: "Home" },
  { value: "vehicles", label: "Vehicles" },
  { value: "sports", label: "Sports" },
  { value: "books", label: "Books" },
  { value: "other", label: "Other" },
];

export function categoryLabel(value) {
  return CATEGORIES.find((c) => c.value === value)?.label || "Other";
}
