import type { ReactNode } from 'react';
import { motion, useReducedMotion } from 'motion/react';

/** Короткое плавное появление страницы. */
export function PageTransition({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.32, 0.72, 0, 1] }}
    >
      {children}
    </motion.div>
  );
}
