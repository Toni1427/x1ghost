export const splitTextLines = (value: string) => value.split(/\r?\n/);

export const normalizeTextLines = (value?: string[]) =>
  value?.map((line) => line.trim()).filter(Boolean);
