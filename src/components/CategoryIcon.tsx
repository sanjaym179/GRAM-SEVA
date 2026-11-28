import {
  AlertTriangle,
  Construction,
  Droplets,
  HelpCircle,
  LampFloor,
  Leaf,
  ShieldAlert,
  Sparkles,
  Trash2,
  Waves,
  Zap,
} from 'lucide-react';
import type { ComplaintCategory } from '../types/complaint';

interface CategoryIconProps {
  category: ComplaintCategory | string;
  className?: string;
}

export function CategoryIcon({ category, className = 'w-5 h-5' }: CategoryIconProps) {
  switch (category) {
    case 'Road Problems':
      return <Construction className={className} aria-hidden="true" />;
    case 'Drainage Problems':
      return <Waves className={className} aria-hidden="true" />;
    case 'Water Supply':
      return <Droplets className={className} aria-hidden="true" />;
    case 'Street Lights':
      return <LampFloor className={className} aria-hidden="true" />;
    case 'Waste Management':
      return <Trash2 className={className} aria-hidden="true" />;
    case 'Sanitation':
      return <Sparkles className={className} aria-hidden="true" />;
    case 'Electricity':
      return <Zap className={className} aria-hidden="true" />;
    case 'Public Safety':
      return <ShieldAlert className={className} aria-hidden="true" />;
    case 'Environmental Issues':
      return <Leaf className={className} aria-hidden="true" />;
    default:
      return <HelpCircle className={className} aria-hidden="true" />;
  }
}

export function PriorityIcon({ priority, className = 'w-4 h-4' }: { priority: string; className?: string }) {
  if (priority === 'Critical' || priority === 'High') {
    return <AlertTriangle className={className} aria-hidden="true" />;
  }
  return null;
}
