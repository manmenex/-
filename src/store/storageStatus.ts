import { create } from 'zustand';

/**
 * storageStatus.ts — ที่เก็บข้อมูลในเครื่องยังดีอยู่ไหม
 *
 * แยกจาก store หลักเพราะ store หลักเขียนลงดิสก์ทุกครั้งที่เปลี่ยน
 * ถ้าอ่านไม่ได้แล้วไปตั้งค่าในนั้น มันจะเขียนข้อมูลว่างทับของจริงทันที
 */
export const useStorageStatus = create<{
  /** เปิดแอปแล้วอ่านข้อมูลเดิมไม่ได้ ห้ามเขียนอะไรทับจนกว่าจะอ่านได้ */
  unreadable: boolean;
  /** เขียนรอบล่าสุดไม่สำเร็จ (พื้นที่เต็มเป็นหลัก) */
  saveFailed: boolean;
}>(() => ({ unreadable: false, saveFailed: false }));
