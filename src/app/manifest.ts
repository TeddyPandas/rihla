import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Zaadul Moussafir — زاد المسافر',
    short_name: 'Zaadul Moussafir',
    description: 'Suivi collectif et hors-ligne des zikr pour la ziyara à Fès (19–27 déc. 2026)',
    start_url: '/',
    display: 'standalone',
    background_color: '#F4EEE1',
    theme_color: '#1F4D3A',
    orientation: 'portrait',
    icons: [
      {
        src: '/icons/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
      },
      {
        src: '/icons/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
      },
      {
        src: '/icons/maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
