import React from 'react';

export type StatusTone = 'success' | 'warning' | 'danger' | 'neutral';

interface StatusBadgeProps {
  label?: string;
  value: string;
  tone: StatusTone;
}

const DOT_COLORS: Record<StatusTone, string> = {
  success: 'bg-[#15803D]',
  warning: 'bg-[#B45309]',
  danger: 'bg-[#B91C1C]',
  neutral: 'bg-[#888888]',
};

const TEXT_COLORS: Record<StatusTone, string> = {
  success: 'text-[#111111]',
  warning: 'text-[#111111]',
  danger: 'text-[#B91C1C]',
  neutral: 'text-[#666666]',
};

export const StatusBadge: React.FC<StatusBadgeProps> = ({ label, value, tone }) => {
  return (
    <span className="inline-flex items-center gap-2 text-[13px]">
      <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${DOT_COLORS[tone]}`} />
      {label && <span className="text-[#666666]">{label}:</span>}
      <span className={`font-medium ${TEXT_COLORS[tone]}`}>{value}</span>
    </span>
  );
};
