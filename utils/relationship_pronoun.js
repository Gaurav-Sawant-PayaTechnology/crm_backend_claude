export const relationshipOptions = [
  { value: 'Son', label: 'Son', pronoun: { subject: 'he', object: 'him', possessive: 'his' } },
  {
    value: 'Daughter',
    label: 'Daughter',
    pronoun: { subject: 'she', object: 'her', possessive: 'her' },
  },
  {
    value: 'Brother',
    label: 'Brother',
    pronoun: { subject: 'he', object: 'him', possessive: 'his' },
  },
  {
    value: 'Sister',
    label: 'Sister',
    pronoun: { subject: 'she', object: 'her', possessive: 'her' },
  },
  {
    value: 'Mother',
    label: 'Mother',
    pronoun: { subject: 'she', object: 'her', possessive: 'her' },
  },
  {
    value: 'Father',
    label: 'Father',
    pronoun: { subject: 'he', object: 'him', possessive: 'his' },
  },
  {
    value: 'Grandmother',
    label: 'Grandmother',
    pronoun: { subject: 'she', object: 'her', possessive: 'her' },
  },
  {
    value: 'Grandfather',
    label: 'Grandfather',
    pronoun: { subject: 'he', object: 'him', possessive: 'his' },
  },
  { value: 'Uncle', label: 'Uncle', pronoun: { subject: 'he', object: 'him', possessive: 'his' } },
  { value: 'Aunt', label: 'Aunt', pronoun: { subject: 'she', object: 'her', possessive: 'her' } },
  {
    value: 'Cousin',
    label: 'Cousin',
    pronoun: { subject: 'they', object: 'them', possessive: 'their' },
  },
  {
    value: 'Nephew',
    label: 'Nephew',
    pronoun: { subject: 'he', object: 'him', possessive: 'his' },
  },
  { value: 'Niece', label: 'Niece', pronoun: { subject: 'she', object: 'her', possessive: 'her' } },
  {
    value: 'Brother-in-law',
    label: 'Brother-in-law',
    pronoun: { subject: 'he', object: 'him', possessive: 'his' },
  },
  {
    value: 'Sister-in-law',
    label: 'Sister-in-law',
    pronoun: { subject: 'she', object: 'her', possessive: 'her' },
  },
  {
    value: 'Father-in-law',
    label: 'Father-in-law',
    pronoun: { subject: 'he', object: 'him', possessive: 'his' },
  },
  {
    value: 'Mother-in-law',
    label: 'Mother-in-law',
    pronoun: { subject: 'she', object: 'her', possessive: 'her' },
  },
  {
    value: 'Son-in-law',
    label: 'Son-in-law',
    pronoun: { subject: 'he', object: 'him', possessive: 'his' },
  },
  {
    value: 'Daughter-in-law',
    label: 'Daughter-in-law',
    pronoun: { subject: 'she', object: 'her', possessive: 'her' },
  },
  {
    value: 'Friend',
    label: 'Friend',
    pronoun: { subject: 'they', object: 'them', possessive: 'their' },
  },
  {
    value: 'Colleague',
    label: 'Colleague',
    pronoun: { subject: 'they', object: 'them', possessive: 'their' },
  },
  {
    value: 'Neighbor',
    label: 'Neighbor',
    pronoun: { subject: 'they', object: 'them', possessive: 'their' },
  },
  {
    value: 'Mentor',
    label: 'Mentor',
    pronoun: { subject: 'they', object: 'them', possessive: 'their' },
  },
  {
    value: 'Mentee',
    label: 'Mentee',
    pronoun: { subject: 'they', object: 'them', possessive: 'their' },
  },
  {
    value: 'Spouse',
    label: 'Spouse',
    pronoun: { subject: 'they', object: 'them', possessive: 'their' },
  },
  {
    value: 'Partner',
    label: 'Partner',
    pronoun: { subject: 'they', object: 'them', possessive: 'their' },
  },
  {
    value: 'Self',
    label: 'Self',
    pronoun: { subject: 'they', object: 'them', possessive: 'their' },
  },
  {
    value: 'Other',
    label: 'Other',
    pronoun: { subject: 'they', object: 'them', possessive: 'their' },
  },
];

export const getPronoun = (relationship) => {
  const match = relationshipOptions.find((option) => option.value === relationship);
  return match ? match.pronoun : null; // Return the pronoun if found, otherwise return null
};
