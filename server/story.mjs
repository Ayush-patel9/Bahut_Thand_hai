// The guided story: 20 blankets and 6 jackets at one collection point, two shelters asking, and two volunteers.
// Every name is fictional. The numbers are small on purpose, so a viewer can check each one by eye.
export const STORY = {
  point: 'Hostel Gate', pointArea: 'Lajpat Nagar',
  first: { name: 'Seva Community Home', area: 'Saket' },
  second: { name: 'Asha Night Shelter', area: 'Lajpat Nagar' },
  volunteers: ['Priya', 'Ravi'],
  blankets: 20, jackets: 6, firstNeeds: 20, secondNeeds: 10, newTotal: 12,
};

const AREAS = { 'Lajpat Nagar': [28.57, 77.24], Saket: [28.52, 77.21] };

export function storyWorkspace(now = new Date().toISOString()) {
  const later = (minutes) => new Date(Date.parse(now) + minutes * 60_000).toISOString();
  const lot = (id, item, quantity) => ({ id, name: STORY.point, area: STORY.pointArea, item, quantity, inspected: true,
    mapPoint: AREAS[STORY.pointArea], createdAt: now, loggedQuantity: quantity, ...(item === 'Jackets' && { size: 'Adult M' }) });
  const need = (id, shelter, item, quantity, priority, due) => ({ id, name: shelter.name, area: shelter.area, item, quantity, priority,
    mapPoint: AREAS[shelter.area], verifiedAt: now, createdAt: now, neededBy: later(due), ...(item === 'Jackets' && { size: 'Adult M' }) });
  return {
    mode: 'demo', variant: 'story', title: 'Tonight’s blanket run', version: 1, updatedAt: now,
    stock: [lot('lot-blankets', 'Blankets', STORY.blankets), lot('lot-jackets', 'Jackets', STORY.jackets)],
    requests: [
      need('need-seva', STORY.first, 'Blankets', STORY.firstNeeds, 'High', 120),
      need('need-asha', STORY.second, 'Blankets', STORY.secondNeeds, 'Normal', 180),
      need('need-asha-jackets', STORY.second, 'Jackets', STORY.jackets, 'Normal', 180),
    ],
    pickups: [], incidents: [], activity: [], applied: [],
  };
}

// An empty drive anyone with the link can edit, with a demo drive's rules: no sign-in, expires 14 days after the last change.
export function openWorkspace(now = new Date().toISOString()) {
  return { mode: 'demo', variant: 'own', title: null, version: 1, updatedAt: now,
    stock: [], requests: [], pickups: [], incidents: [], activity: [], applied: [] };
}
