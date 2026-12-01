interface Props {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  decimals?: number;
  unit?: string;
  onChange: (value: number) => void;
}

export function RangeField({ label, value, min, max, step = 1, decimals, unit = '', onChange }: Props) {
  const digits = decimals ?? (step === 1 ? 0 : 1);
  return <label className="range-field">
    <span>{label}<strong>{value.toFixed(digits)}{unit}</strong></span>
    <input type="range" min={min} max={max} step={step} value={value}
      onChange={event => onChange(event.currentTarget.valueAsNumber)} />
  </label>;
}
