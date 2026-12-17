/**
 * Logo resmi SBUM (wordmark putih futuristik dari tim desain) diekstrak menjadi PNG
 * transparan di public/brand: versi putih untuk latar gelap, versi navy untuk latar terang.
 * Wordmark selalu dipasangkan dengan nama perusahaan + tagline agar lockup tetap lengkap.
 */
const WORDMARK_WHITE = '/brand/sbum-wordmark-white.png';
const WORDMARK_NAVY = '/brand/sbum-wordmark-navy.png';

export function SbumFullLogo({
  className = '',
  onDark = false,
}: {
  className?: string;
  onDark?: boolean;
}) {
  return (
    <div className={`inline-flex flex-col select-none ${className}`}>
      <img
        src={onDark ? WORDMARK_WHITE : WORDMARK_NAVY}
        alt=""
        aria-hidden="true"
        draggable={false}
        className="w-[210px] sm:w-[250px] h-auto select-none"
      />
      <div
        className="mt-2.5 flex flex-col gap-1.5"
        role="img"
        aria-label="SBUM — PT Sinar Bunga Mas, One Stop Business Services"
      >
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className="h-px w-5 bg-[#C89312]" />
          <span
            className={`text-[12px] font-extrabold tracking-[0.16em] whitespace-nowrap ${
              onDark ? 'text-white' : 'text-[#0B2453]'
            }`}
          >
            PT SINAR BUNGA MAS
          </span>
          <span aria-hidden="true" className="h-px w-5 bg-[#C89312]" />
        </div>
        <span
          className={`text-[8.5px] font-bold tracking-[0.3em] whitespace-nowrap ${
            onDark ? 'text-[#F3CA62]' : 'text-slate-500'
          }`}
        >
          ONE STOP BUSINESS SERVICES
        </span>
      </div>
    </div>
  );
}

export function SbumBadgeIcon({ className = 'w-10 h-10' }: { className?: string }) {
  return (
    <div
      className={`${className} rounded-xl bg-gradient-to-br from-[#143A63] via-[#0B2453] to-[#071633] ring-1 ring-[#C89312]/70 shadow-sm shrink-0 flex items-center justify-center overflow-hidden`}
    >
      <img
        src={WORDMARK_WHITE}
        alt="SBUM"
        draggable={false}
        className="w-[84%] h-auto select-none"
      />
    </div>
  );
}
