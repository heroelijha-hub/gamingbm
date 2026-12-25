import type { NextConfig } from "next";

const withNextIntl = require('next-intl/plugin')('./src/i18n/request.ts');

const nextConfig: NextConfig = {
  compress: true,
  serverExternalPackages: ['pdfkit', 'fontkit', '@swc/helpers'],
  experimental: {
    serverActions: {
      bodySizeLimit: '10mb',
    },
    staticGenerationRetryCount: 3,
    staticGenerationMaxConcurrency: 2,
    staticGenerationMinPagesPerWorker: 25,
  },
  turbopack: {},

  images: {
    loader: 'custom',
    loaderFile: './src/lib/cloudinaryLoader.ts',
    deviceSizes: [384, 640, 1080, 1600],
    imageSizes: [64, 128, 256],
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'res.cloudinary.com',
      },
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
      },
    ],
  },
  async redirects() {
    return [
      {
        source: '/categorie-produit/:path*',
        destination: '/product-category/:path*',
        permanent: true,
      },
      {
        source: '/etiquette-produit/:path*',
        destination: '/shop',
        permanent: true,
      },
      {
        source: '/produit/:path*',
        destination: '/product/:path*',
        permanent: true,
      },
      {
        source: '/team/:path*',
        destination: '/',
        permanent: true,
      },
      {
        source: '/pricing-table',
        destination: '/',
        permanent: true,
      },
      {
        source: '/blogs',
        destination: '/blog',
        permanent: true,
      },
      {
        source: '/allgemeine-verkaufsbedingungen',
        destination: '/allgemeine-geschaeftsbedingungen',
        permanent: true,
      },
      {
        source: '/versandrichtlinien',
        destination: '/versand-und-lieferung',
        permanent: true,
      },
      {
        source: '/zahlungpolitik',
        destination: '/zahlungsinformationen',
        permanent: true,
      },
      {
        source: '/rueckgabe--und-erstattungsrichtlinien',
        destination: '/rueckgabe-und-ruecksendungen',
        permanent: true,
      },
      {
        source: '/datenschutzerklearung',
        destination: '/datenschutzerklaerung',
        permanent: true,
      },
      {
        source: '/garantie-und-geweahrleistung',
        destination: '/garantie-und-gewaehrleistung',
        permanent: true,
      },
      {
        source: '/orders',
        destination: '/order-tracking',
        permanent: true,
      },

      {
        source: '/wp-content/:path*',
        destination: '/',
        permanent: true,
      },
      {
        source: '/wp-json/:path*',
        destination: '/',
        permanent: true,
      },
      {
        source: '/wp-includes/:path*',
        destination: '/',
        permanent: true,
      },
      {
        source: '/wp-admin/:path*',
        destination: '/',
        permanent: true,
      }
    ];
  },
  async headers() {
    return [
      {
        // Cache static assets and media for 1 year
        source: '/:all*(svg|jpg|jpeg|png|webp|avif|ico|woff|woff2)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        // Apply security headers to all routes
        source: '/(.*)',
        headers: [
          {
            key: 'X-Frame-Options',
            value: 'SAMEORIGIN',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'X-DNS-Prefetch-Control',
            value: 'on',
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
          },
          {
            key: 'Content-Security-Policy',
            value: "default-src 'self'; script-src 'self' 'unsafe-inline' https://js.stripe.com https://www.paypal.com https://us.i.posthog.com https://us-assets.i.posthog.com https://www.googletagmanager.com https://www.google-analytics.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob: https://res.cloudinary.com https://images.unsplash.com https://*.stripe.com https://www.google-analytics.com https://www.googletagmanager.com; font-src 'self' https://fonts.gstatic.com; connect-src 'self' https://api.stripe.com https://api-m.paypal.com https://us.i.posthog.com https://us-assets.i.posthog.com https://www.google-analytics.com https://www.googletagmanager.com; frame-src 'self' https://js.stripe.com https://www.paypal.com; object-src 'none'; base-uri 'self'; form-action 'self' https://www.paypal.com https://*.stripe.com; frame-ancestors 'self';",
          },
        ],
      },
    ];
  },
};

export default withNextIntl(nextConfig);
