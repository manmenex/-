/** สีทุกตัวชี้ไป CSS variable ใน styles.css โหมดมืดจึงเปลี่ยนพร้อมกันทั้งแอป */
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        /** พื้นหลังของหน้า */
        canvas: token('canvas'),
        /** ผิวของการ์ด */
        paper: token('paper'),
        /** ช่องกรอกและปุ่มรอง จมลงจากการ์ดหนึ่งระดับ */
        'paper-sunk': token('paper-sunk'),
        ink: token('ink'),
        'ink-soft': token('ink-soft'),
        'ink-faint': token('ink-faint'),
        rule: token('rule'),
        accent: token('accent'),
        'accent-strong': token('accent-strong'),
        'accent-soft': token('accent-soft'),
        'on-accent': token('on-accent'),
        owed: token('owed'),
        'owed-soft': token('owed-soft'),
        settled: token('settled'),
      },
      fontFamily: {
        sans: ['"IBM Plex Sans Thai"', 'system-ui', '-apple-system', 'sans-serif'],
      },
      fontSize: {
        '2xs': ['0.75rem', { lineHeight: '1.125rem' }],
      },
      spacing: {
        touch: '2.75rem',
      },
    },
  },
  plugins: [],
};
