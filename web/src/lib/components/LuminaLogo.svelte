<script lang="ts">
  import type { ClassValue } from 'svelte/elements';

  interface Props {
    variant?: 'icon' | 'inline';
    size?: 'tiny' | 'small' | 'medium' | 'large' | 'giant';
    class?: ClassValue;
  }

  let { variant = 'inline', size = 'medium', class: className = '' }: Props = $props();

  const uid = $props.id();

  const iconSizeClass: Record<NonNullable<Props['size']>, string> = {
    tiny: 'size-5',
    small: 'size-7',
    medium: 'size-9',
    large: 'size-12',
    giant: 'size-20',
  };

  const textSizeClass: Record<NonNullable<Props['size']>, string> = {
    tiny: 'text-sm',
    small: 'text-base',
    medium: 'text-xl',
    large: 'text-2xl',
    giant: 'text-4xl',
  };
</script>

<span class={['inline-flex items-center gap-2.5 select-none', className]} aria-label="Lumina">
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 512 512"
    fill="none"
    class={[iconSizeClass[size], 'shrink-0']}
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="{uid}-b0" x1="256" y1="172" x2="400.5" y2="95.5" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#22D3EE" />
        <stop offset="100%" stop-color="#06B6D4" />
      </linearGradient>
      <linearGradient id="{uid}-b1" x1="328.7" y1="214" x2="467.3" y2="300.9" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#0EA5E9" />
        <stop offset="100%" stop-color="#3B82F6" />
      </linearGradient>
      <linearGradient id="{uid}-b2" x1="328.7" y1="298" x2="322.7" y2="461.4" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#4F46E5" />
        <stop offset="100%" stop-color="#6366F1" />
      </linearGradient>
      <linearGradient id="{uid}-b3" x1="256" y1="340" x2="111.5" y2="416.5" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#6366F1" />
        <stop offset="100%" stop-color="#A855F7" />
      </linearGradient>
      <linearGradient id="{uid}-b4" x1="183.3" y1="298" x2="44.7" y2="211.1" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#F59E0B" />
        <stop offset="100%" stop-color="#EA580C" />
      </linearGradient>
      <linearGradient id="{uid}-b5" x1="183.3" y1="214" x2="189.3" y2="50.6" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#FBBF24" />
        <stop offset="100%" stop-color="#22D3EE" />
      </linearGradient>
      <linearGradient id="{uid}-core" x1="212" y1="212" x2="300" y2="300" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#38BDF8" />
        <stop offset="50%" stop-color="#818CF8" />
        <stop offset="100%" stop-color="#FBBF24" />
      </linearGradient>
    </defs>
    <path
      d="M 256.00 172.00 L 308.26 46.42 A 216.00 216.00 0 0 1 459.99 184.96 L 326.29 210.00 Z"
      fill="url(#{uid}-b0)"
    />
    <path
      d="M 328.75 214.00 L 463.63 196.46 A 216.00 216.00 0 0 1 419.51 397.14 L 330.98 293.87 Z"
      fill="url(#{uid}-b1)"
    />
    <path
      d="M 328.75 298.00 L 411.38 406.05 A 216.00 216.00 0 0 1 215.53 468.17 L 260.69 339.87 Z"
      fill="url(#{uid}-b2)"
    />
    <path
      d="M 256.00 340.00 L 203.74 465.58 A 216.00 216.00 0 0 1 52.01 327.04 L 185.71 302.00 Z"
      fill="url(#{uid}-b3)"
    />
    <path
      d="M 183.25 298.00 L 48.37 315.54 A 216.00 216.00 0 0 1 92.49 114.86 L 181.02 218.13 Z"
      fill="url(#{uid}-b4)"
    />
    <path
      d="M 183.25 214.00 L 100.62 105.95 A 216.00 216.00 0 0 1 296.47 43.83 L 251.31 172.13 Z"
      fill="url(#{uid}-b5)"
    />
    <polygon
      points="256.00,212.00 294.11,234.00 294.11,278.00 256.00,300.00 217.89,278.00 217.89,234.00"
      fill="url(#{uid}-core)"
      opacity="0.92"
    />
    <circle cx="256" cy="256" r="18" fill="#FFFFFF" opacity="0.95" />
  </svg>
  {#if variant === 'inline'}
    <span class={[textSizeClass[size], 'font-semibold tracking-tight text-neutral-900 dark:text-white']}> Lumina </span>
  {/if}
</span>
