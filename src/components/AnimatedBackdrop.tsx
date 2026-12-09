import { useAppTheme } from '../context/ThemeContext';

const CONSTELLATION_NODES = [
  { top: '12%', left: '14%', size: 8, delay: '0s' },
  { top: '24%', left: '78%', size: 10, delay: '-2.5s' },
  { top: '38%', left: '32%', size: 6, delay: '-5s' },
  { top: '52%', left: '86%', size: 9, delay: '-7.2s' },
  { top: '66%', left: '18%', size: 11, delay: '-3.4s' },
  { top: '74%', left: '62%', size: 7, delay: '-9.1s' },
  { top: '18%', left: '50%', size: 8, delay: '-6s' },
  { top: '84%', left: '38%', size: 9, delay: '-1.8s' },
  { top: '44%', left: '64%', size: 6, delay: '-4.6s' },
];

export function AnimatedBackdrop() {
  const { bgAnimation } = useAppTheme();

  if (bgAnimation === 'none') {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className="no-print pointer-events-none fixed inset-0 -z-10 overflow-hidden"
    >
      {bgAnimation === 'aurora-mesh' && (
        <>
          <div
            className="animate-aurora-a absolute -top-32 -left-24 w-[44rem] h-[44rem] rounded-full blur-3xl"
            style={{
              background: 'radial-gradient(circle, var(--orb-1) 0%, transparent 70%)',
            }}
          />
          <div
            className="animate-aurora-b absolute top-1/3 -right-32 w-[40rem] h-[40rem] rounded-full blur-3xl"
            style={{
              background: 'radial-gradient(circle, var(--orb-2) 0%, transparent 70%)',
            }}
          />
          <div
            className="animate-aurora-a absolute -bottom-40 left-1/3 w-[36rem] h-[36rem] rounded-full blur-3xl"
            style={{
              background: 'radial-gradient(circle, var(--orb-3) 0%, transparent 70%)',
            }}
          />
        </>
      )}

      {bgAnimation === 'geometric-grid' && (
        <>
          <div
            className="absolute inset-0"
            style={{
              backgroundImage:
                'linear-gradient(to right, var(--grid-line) 1px, transparent 1px), linear-gradient(to bottom, var(--grid-line) 1px, transparent 1px)',
              backgroundSize: '48px 48px',
            }}
          />
          <div
            className="animate-grid-glow absolute -top-24 left-1/4 w-[42rem] h-[42rem] rounded-full blur-3xl"
            style={{
              background: 'radial-gradient(circle, var(--orb-1) 0%, transparent 68%)',
            }}
          />
        </>
      )}

      {bgAnimation === 'floating-ribbons' && (
        <>
          <div
            className="animate-ribbon absolute top-[12%] -left-24 w-[130%] h-40 blur-2xl"
            style={{
              background:
                'linear-gradient(90deg, transparent 0%, var(--orb-1) 35%, var(--orb-2) 65%, transparent 100%)',
            }}
          />
          <div
            className="animate-ribbon absolute bottom-[14%] -left-20 w-[130%] h-32 blur-2xl"
            style={{
              animationDelay: '-8s',
              background:
                'linear-gradient(90deg, transparent 0%, var(--orb-3) 30%, var(--orb-1) 70%, transparent 100%)',
            }}
          />
        </>
      )}

      {bgAnimation === 'constellation-dots' && (
        <>
          <div
            className="absolute inset-0"
            style={{
              backgroundImage: 'radial-gradient(var(--grid-line) 1.5px, transparent 1.5px)',
              backgroundSize: '36px 36px',
            }}
          />
          {CONSTELLATION_NODES.map((node, idx) => (
            <div
              key={idx}
              className="animate-constellation absolute rounded-full"
              style={{
                top: node.top,
                left: node.left,
                width: `${node.size}px`,
                height: `${node.size}px`,
                animationDelay: node.delay,
                background: 'var(--accent-primary)',
                boxShadow: '0 0 18px 4px var(--orb-1)',
              }}
            />
          ))}
        </>
      )}

      {bgAnimation === 'orbital-rings' && (
        <>
          <div
            className="animate-orbital-cw absolute top-1/2 left-1/2 w-[54rem] h-[54rem] rounded-full border"
            style={{ borderColor: 'var(--grid-line)' }}
          >
            <span
              className="absolute -top-1.5 left-1/2 w-3 h-3 rounded-full"
              style={{ background: 'var(--accent-primary)', opacity: 0.45 }}
            />
          </div>
          <div
            className="animate-orbital-ccw absolute top-1/2 left-1/2 w-[38rem] h-[38rem] rounded-full border border-dashed"
            style={{ borderColor: 'var(--grid-line)' }}
          >
            <span
              className="absolute top-1/2 -right-1.5 w-2.5 h-2.5 rounded-full"
              style={{ background: 'var(--accent-primary)', opacity: 0.35 }}
            />
          </div>
          <div
            className="animate-aurora-b absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[32rem] h-[32rem] rounded-full blur-3xl"
            style={{
              background: 'radial-gradient(circle, var(--orb-2) 0%, transparent 72%)',
            }}
          />
        </>
      )}

      {bgAnimation === 'prism-beams' && (
        <>
          <div
            className="animate-prism absolute -top-20 left-[12%] w-64 h-[130%] blur-2xl"
            style={{
              background:
                'linear-gradient(180deg, transparent 0%, var(--orb-1) 45%, transparent 100%)',
            }}
          />
          <div
            className="animate-prism absolute -top-20 left-[48%] w-72 h-[130%] blur-3xl"
            style={{
              animationDelay: '-5s',
              background:
                'linear-gradient(180deg, transparent 0%, var(--orb-2) 50%, transparent 100%)',
            }}
          />
          <div
            className="animate-prism absolute -top-20 right-[10%] w-56 h-[130%] blur-2xl"
            style={{
              animationDelay: '-10s',
              background:
                'linear-gradient(180deg, transparent 0%, var(--orb-3) 45%, transparent 100%)',
            }}
          />
        </>
      )}

      {bgAnimation === 'wave-horizon' && (
        <>
          <div
            className="animate-wave-horizon absolute -bottom-24 -left-16 w-[125%] h-64 rounded-[100%] blur-2xl"
            style={{
              background:
                'linear-gradient(90deg, var(--orb-1) 0%, var(--orb-2) 50%, var(--orb-3) 100%)',
            }}
          />
          <div
            className="animate-wave-horizon absolute -bottom-32 -left-10 w-[120%] h-56 rounded-[100%] blur-3xl"
            style={{
              animationDelay: '-9s',
              background:
                'linear-gradient(90deg, var(--orb-3) 0%, var(--orb-1) 55%, var(--orb-2) 100%)',
            }}
          />
        </>
      )}
    </div>
  );
}
