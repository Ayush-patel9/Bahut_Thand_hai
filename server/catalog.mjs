// Item categories and sizes. The four winter categories and the size list ship with the app; coordinators can add their own
// (stored as `workspace.catalog`) so a drive can handle, say, socks or hot-water bottles without a code change.
export const ITEMS = ['Blankets', 'Jackets', 'Sweaters', 'Winter kits'];
export const SIZES = ['Adult S', 'Adult M', 'Adult L', 'Adult XL', 'Child S', 'Child M', 'Child L'];
export const BUILT_IN_SIZED = ['Jackets'];
export const MAX_CUSTOM_ITEMS = 8;
export const MAX_CUSTOM_SIZES = 12;

export const itemsOf = (state) => [...ITEMS, ...(state?.catalog?.items ?? []).map((entry) => entry.name)];
export const sizedOf = (state) => [...BUILT_IN_SIZED, ...(state?.catalog?.items ?? []).filter((entry) => entry.sized).map((entry) => entry.name)];
export const sizesOf = (state) => [...SIZES, ...(state?.catalog?.sizes ?? [])];

export const catalogView = (state) => ({
  items: itemsOf(state), sized: sizedOf(state), sizes: sizesOf(state),
  custom: { items: state?.catalog?.items ?? [], sizes: state?.catalog?.sizes ?? [] },
  limits: { items: MAX_CUSTOM_ITEMS, sizes: MAX_CUSTOM_SIZES },
});
