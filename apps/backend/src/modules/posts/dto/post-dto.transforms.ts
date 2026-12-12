export const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export const trimOptionalString = ({ value }: { value: unknown }): unknown => {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return value;
};

export const parseStrictOptionalInt = ({ value }: { value: unknown }): unknown => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return undefined;
    }
    if (!/^-?\d+$/.test(trimmed)) {
      return value;
    }
    return Number(trimmed);
  }
  return value;
};

export const parseStrictNumber = ({ value }: { value: unknown }): unknown => {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return NaN;
    return Number(trimmed);
  }
  return NaN;
};

export const parseStrictOptionalNumber = ({
  value,
}: {
  value: unknown;
}): unknown => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return parseStrictNumber({ value });
};

export const parseBooleanDefaultTrue = ({
  value,
}: {
  value: unknown;
}): unknown => {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (value === '') {
    return true;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0') return false;
  }
  return value;
};

