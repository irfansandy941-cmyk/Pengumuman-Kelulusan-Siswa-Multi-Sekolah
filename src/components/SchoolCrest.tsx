import { useState } from 'react';
import { GraduationCap } from 'lucide-react';
import { validateSafeImageUrl } from '../utils/portalLogic';

interface SchoolCrestProps {
  logoUrl?: string;
  schoolName: string;
  size?: 'sm' | 'md' | 'lg';
}

export function SchoolCrest({ logoUrl, schoolName, size = 'md' }: SchoolCrestProps) {
  const [failed, setFailed] = useState(false);
  const safeUrl = logoUrl && validateSafeImageUrl(logoUrl) ? logoUrl : '';

  const sizeClass =
    size === 'sm' ? 'w-10 h-10' : size === 'lg' ? 'w-16 h-16' : 'w-12 h-12';
  const iconClass = size === 'sm' ? 'w-5 h-5' : size === 'lg' ? 'w-8 h-8' : 'w-6 h-6';

  if (!safeUrl || failed) {
    return (
      <div
        className={`${sizeClass} rounded-xl theme-accent-soft border theme-border flex items-center justify-center theme-accent-text shrink-0`}
        aria-label={`Lambang ${schoolName}`}
      >
        <GraduationCap className={iconClass} aria-hidden="true" />
      </div>
    );
  }

  return (
    <div
      className={`${sizeClass} rounded-xl bg-white border theme-border overflow-hidden flex items-center justify-center shrink-0 p-1`}
    >
      <img
        src={safeUrl}
        alt={`Logo resmi ${schoolName}`}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full h-full object-contain"
      />
    </div>
  );
}
