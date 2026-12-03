"use client";

import React, { createContext, useContext, useEffect, useState, useCallback } from "react";
import { usePathname, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import { TOUR_STEPS, TourStep } from "@/lib/tourSteps";
import SpotlightTour from "./SpotlightTour";

interface TourContextValue {
  isActive: boolean;
  currentStepIndex: number;
  currentStep: TourStep | null;
  totalSteps: number;
  startTour: () => void;
  nextStep: () => void;
  prevStep: () => void;
  skipTour: () => void;
}

const TourContext = createContext<TourContextValue | null>(null);

const getStorageKey = (userId: string) => `axon_tour_done_${userId}`;

export function TourProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();

  const [userId, setUserId] = useState<string | null>(null);
  const [isActive, setIsActive] = useState(false);
  const [currentStepIndex, setCurrentStepIndex] = useState(0);

  // ตรวจสอบสถานะการล็อกอิน และเปิดทัวร์อัตโนมัติสำหรับผู้ใช้ใหม่
  useEffect(() => {
    let mounted = true;

    const checkSessionAndAutoStart = async () => {
      const { data } = await supabase.auth.getSession();
      const user = data.session?.user;
      if (!mounted || !user) return;

      setUserId(user.id);
      const hasDone = localStorage.getItem(getStorageKey(user.id)) === "true";

      if (!hasDone) {
        setCurrentStepIndex(0);
        setIsActive(true);
        if (pathname !== TOUR_STEPS[0].path) {
          router.push(TOUR_STEPS[0].path);
        }
      }
    };

    checkSessionAndAutoStart();

    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      const user = session?.user;
      if (event === "SIGNED_IN" && user) {
        setUserId(user.id);
        const hasDone = localStorage.getItem(getStorageKey(user.id)) === "true";
        if (!hasDone) {
          setCurrentStepIndex(0);
          setIsActive(true);
          router.push(TOUR_STEPS[0].path);
        }
      } else if (event === "SIGNED_OUT") {
        setUserId(null);
        setIsActive(false);
      }
    });

    return () => {
      mounted = false;
      authListener.subscription.unsubscribe();
    };
  }, []); // รันตอน mount และฟัง auth event

  const markCompleted = useCallback(() => {
    if (userId) {
      localStorage.setItem(getStorageKey(userId), "true");
    }
    setIsActive(false);
  }, [userId]);

  const goToStep = useCallback(
    (index: number) => {
      const targetStep = TOUR_STEPS[index];
      if (!targetStep) return;
      setCurrentStepIndex(index);
      if (pathname !== targetStep.path) {
        router.push(targetStep.path);
      }
    },
    [pathname, router]
  );

  // ใช้สำหรับปุ่ม "เริ่มสอนใช้งานอีกครั้ง"
  const startTour = useCallback(() => {
    setCurrentStepIndex(0);
    setIsActive(true);
    if (pathname !== TOUR_STEPS[0].path) {
      router.push(TOUR_STEPS[0].path);
    }
  }, [pathname, router]);

  const nextStep = useCallback(() => {
    if (currentStepIndex < TOUR_STEPS.length - 1) {
      goToStep(currentStepIndex + 1);
    } else {
      markCompleted();
    }
  }, [currentStepIndex, goToStep, markCompleted]);

  const prevStep = useCallback(() => {
    if (currentStepIndex > 0) {
      goToStep(currentStepIndex - 1);
    }
  }, [currentStepIndex, goToStep]);

  const skipTour = useCallback(() => {
    markCompleted();
  }, [markCompleted]);

  const currentStep = isActive ? TOUR_STEPS[currentStepIndex] : null;

  return (
    <TourContext.Provider
      value={{
        isActive,
        currentStepIndex,
        currentStep,
        totalSteps: TOUR_STEPS.length,
        startTour,
        nextStep,
        prevStep,
        skipTour,
      }}
    >
      {children}
      {isActive && currentStep && <SpotlightTour />}
    </TourContext.Provider>
  );
}

export function useTour() {
  const ctx = useContext(TourContext);
  if (!ctx) {
    throw new Error("useTour must be used inside TourProvider");
  }
  return ctx;
}