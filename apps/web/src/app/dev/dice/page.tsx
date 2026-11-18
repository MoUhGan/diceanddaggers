import { notFound } from 'next/navigation';
import { DicePreview } from './dice-preview';

/** Development only: throw the 3D dice without a campaign (tuning their look). */
export default function DiceDevPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <DicePreview />;
}
