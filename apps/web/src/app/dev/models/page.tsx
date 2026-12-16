import { notFound } from 'next/navigation';
import { ModelsPreview } from './models-preview';

/** Development only: every 3D token model, animated, without a campaign (checking the library). */
export default function ModelsDevPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <ModelsPreview />;
}
