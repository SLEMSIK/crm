import type { Config } from 'tailwindcss';
import animate from 'tailwindcss-animate';

const token = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

const config: Config = {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        background: token('background'),
        foreground: token('foreground'),
        'muted-foreground': token('muted-foreground'),
        'subtle-foreground': token('subtle-foreground'),
        surface: token('surface'),
        fill: token('fill'),
        border: token('border'),
        accent: token('accent'),
        'accent-text': token('accent-text'),
        primary: token('primary'),
        'primary-foreground': token('primary-foreground'),
        danger: token('danger'),
        'danger-text': token('danger-text'),
        success: token('success'),
        'success-text': token('success-text'),
        warning: token('warning'),
        'warning-text': token('warning-text'),
        overlay: token('overlay'),
      },
      borderRadius: {
        sm: 'var(--radius-sm)',
        md: 'var(--radius-md)',
        lg: 'var(--radius-lg)',
        xl: 'var(--radius-xl)',
        '2xl': 'var(--radius-2xl)',
      },
      boxShadow: {
        'glass-sm': 'var(--shadow-sm)',
        glass: 'var(--shadow-md)',
        'glass-lg': 'var(--shadow-lg)',
      },
      backdropBlur: {
        glass: 'var(--blur)',
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Text"',
          '"SF Pro Display"',
          'Inter',
          '"Segoe UI"',
          'Roboto',
          'sans-serif',
        ],
      },
      transitionDuration: {
        DEFAULT: '180ms',
      },
      transitionTimingFunction: {
        DEFAULT: 'cubic-bezier(0.32, 0.72, 0, 1)',
      },
    },
  },
  plugins: [animate],
};

export default config;
