import React, { useId } from 'react';

interface MicLogoProps {
  className?: string;
  decorative?: boolean;
}

/**
 * Confirmed pointer-style MIC brand mark (MIC-Focus.svg).
 * Uses unique per-instance gradient IDs to avoid SVG <defs> collisions when mounted multiple times.
 */
export const MicLogo: React.FC<MicLogoProps> = ({
  className = 'w-[49px] h-auto shrink-0',
  decorative = true,
}) => {
  const uid = useId().replace(/:/g, '');
  const foldId = `micFocusFold-${uid}`;
  const arrowId = `micFocusArrow-${uid}`;
  const cId = `micFocusC-${uid}`;
  const stemId = `micFocusStem-${uid}`;
  const haloId = `micFocusHalo-${uid}`;
  const aquaId = `micFocusAqua-${uid}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 860 576"
      className={className}
      aria-hidden={decorative ? 'true' : undefined}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : 'Make It Clear'}
    >
      <defs>
        <linearGradient
          id={foldId}
          gradientUnits="userSpaceOnUse"
          x1="20"
          y1="31"
          x2="105"
          y2="556"
        >
          <stop stopColor="#08184F" />
          <stop offset="1" stopColor="#143575" />
        </linearGradient>
        <linearGradient
          id={arrowId}
          gradientUnits="userSpaceOnUse"
          x1="48"
          y1="28"
          x2="323"
          y2="376"
        >
          <stop stopColor="#1842BF" />
          <stop offset=".58" stopColor="#225FFE" />
          <stop offset="1" stopColor="#246DFC" />
        </linearGradient>
        <linearGradient
          id={cId}
          gradientUnits="userSpaceOnUse"
          x1="715"
          y1="28"
          x2="585"
          y2="535"
        >
          <stop stopColor="#316AFF" />
          <stop offset=".52" stopColor="#1844D5" />
          <stop offset="1" stopColor="#2259ED" />
        </linearGradient>
        <linearGradient
          id={stemId}
          gradientUnits="userSpaceOnUse"
          x1="370"
          y1="275"
          x2="423"
          y2="555"
        >
          <stop stopColor="#04D8EB" />
          <stop offset="1" stopColor="#00ABDD" />
        </linearGradient>
        <radialGradient id={haloId}>
          <stop stopColor="#00EEFF" stopOpacity=".34" />
          <stop offset=".38" stopColor="#01D9F3" stopOpacity=".22" />
          <stop offset="1" stopColor="#01DCFF" stopOpacity="0" />
        </radialGradient>
        <linearGradient
          id={aquaId}
          gradientUnits="userSpaceOnUse"
          x1="377"
          y1="142"
          x2="414"
          y2="247"
        >
          <stop stopColor="#03E6EE" />
          <stop offset="1" stopColor="#00BDDC" />
        </linearGradient>
      </defs>
      <g>
        <path
          fill={`url(#${foldId})`}
          d="M20 48Q20 26 44 26L114 96V539Q114 554 99 554H35Q20 554 20 539Z"
        />
        <path
          fill={`url(#${arrowId})`}
          d="M20 48Q20 24 44 24H92Q111 24 123 40L275 242.67 288 194Q291 183 293 195L324 376Q326 388 315 383L146 305Q135 300 147 300L201 298.33 26 65Q20 57 20 48Z"
        />
      </g>
      <g>
        <circle cx="391" cy="197" r="95" fill={`url(#${haloId})`} />
        <path
          d="M391 112V75M333 136 310 109M449 136 472 109"
          fill="none"
          stroke="#06CDDF"
          strokeWidth="17"
          strokeLinecap="round"
        />
        <circle cx="391" cy="197" r="47" fill={`url(#${aquaId})`} />
        <rect
          x="350"
          y="270"
          width="82"
          height="284"
          rx="14"
          fill={`url(#${stemId})`}
        />
      </g>
      <path
        fill={`url(#${cId})`}
        d="M837 126Q842 132 836 139L783 188Q776 195 769 186C742 151 712 131 669 131C599 131 551 195 551 282C551 372 600 432 669 432C710 432 744 412 769 379Q776 369 783 376L835 423Q842 429 837 436C796 490 741 521 668 521C546 521 458 422 458 282C458 144 546 42 668 42C742 42 797 70 837 126Z"
      />
    </svg>
  );
};
