import React from 'react';

interface AudioMeterProps {
  rms: number;
  active: boolean;
}

export const AudioMeter: React.FC<AudioMeterProps> = ({ rms, active }) => {
  const normalized = active ? Math.min(100, Math.round(Math.pow(Math.min(rms / 0.14, 1), 0.65) * 100)) : 0;
  const bars = 14;
  const filledBars = Math.round((normalized / 100) * bars);

  return (
    <div className="flex items-center gap-[3px]" aria-label="Microphone input level">
      {Array.from({ length: bars }).map((_, idx) => {
        const isFilled = idx < filledBars;
        const barColor = isFilled ? 'bg-[#171717]' : 'bg-[#E5E5E5]';
        return <span key={idx} className={`h-3 w-[4px] rounded-[1px] transition-colors duration-75 ${barColor}`} />;
      })}
    </div>
  );
};
