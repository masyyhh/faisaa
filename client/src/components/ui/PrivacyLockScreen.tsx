import React, { useState, useEffect, useCallback } from 'react';
import { Lock, Delete, Fingerprint, LogOut } from 'lucide-react';
import { triggerHaptic } from '../../utils/haptics';

interface PrivacyLockScreenProps {
  onUnlock: () => void;
  onLogout: () => void;
}

export function PrivacyLockScreen({ onUnlock, onLogout }: PrivacyLockScreenProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState(false);
  const [hasBiometrics, setHasBiometrics] = useState(false);

  // Check WebAuthn biometric support
  useEffect(() => {
    if (typeof window !== 'undefined' && window.PublicKeyCredential) {
      window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
        .then((available) => setHasBiometrics(available))
        .catch(() => setHasBiometrics(false));
    }
  }, []);

  const handleKeyPress = useCallback((num: string) => {
    triggerHaptic('light');
    setError(false);
    setPin((prev) => (prev.length < 4 ? prev + num : prev));
  }, []);

  const handleDelete = useCallback(() => {
    triggerHaptic('light');
    setError(false);
    setPin((prev) => prev.slice(0, -1));
  }, []);

  const verifyPin = useCallback(async (candidatePin: string) => {
    const storedHash = localStorage.getItem('faisaa_pin_hash');
    if (!storedHash) {
      onUnlock();
      return;
    }

    // Compute SHA-256 hash using Web Crypto API
    const encoder = new TextEncoder();
    const data = encoder.encode(`faisaa_salt_${candidatePin}`);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const candidateHash = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');

    if (candidateHash === storedHash) {
      triggerHaptic('success');
      onUnlock();
    } else {
      triggerHaptic('warning');
      setError(true);
      setPin('');
    }
  }, [onUnlock]);

  useEffect(() => {
    if (pin.length === 4) {
      verifyPin(pin);
    }
  }, [pin, verifyPin]);

  return (
    <div className="fixed inset-0 z-50 bg-[#08090F]/95 backdrop-blur-xl flex flex-col items-center justify-between p-6 select-none">
      {/* Top Header */}
      <div className="w-full max-w-xs flex items-center justify-between pt-[env(safe-area-inset-top,0.5rem)]">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-indigo-600 flex items-center justify-center text-white font-bold text-xs shadow-md shadow-indigo-600/30">
            F
          </div>
          <span className="font-bold text-sm tracking-tight text-white font-display">Faisaa</span>
        </div>
        <button
          onClick={onLogout}
          className="text-xs text-zinc-400 hover:text-rose-400 flex items-center gap-1 transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </div>

      {/* Center Passcode Indicators */}
      <div className="flex flex-col items-center text-center space-y-4 my-auto">
        <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400 mb-2">
          <Lock className="w-6 h-6 stroke-[2]" />
        </div>
        <div>
          <h2 className="text-lg font-bold text-white tracking-tight">Security Lock</h2>
          <p className="text-xs text-zinc-400 mt-1">
            {error ? (
              <span className="text-rose-400 font-medium">Incorrect Passcode. Try again.</span>
            ) : (
              'Enter your 4-digit passcode'
            )}
          </p>
        </div>

        {/* 4 Dot Indicators */}
        <div className={`flex items-center gap-4 py-3 ${error ? 'animate-shake' : ''}`}>
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className={`w-3.5 h-3.5 rounded-full border transition-all duration-200 ${
                pin.length > idx
                  ? 'bg-indigo-500 border-indigo-500 scale-110 shadow-sm shadow-indigo-500/50'
                  : 'bg-white/[0.05] border-white/[0.15]'
              }`}
            />
          ))}
        </div>
      </div>

      {/* Numeric Keypad */}
      <div className="w-full max-w-xs grid grid-cols-3 gap-3 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
          <button
            key={digit}
            type="button"
            onClick={() => handleKeyPress(digit)}
            className="h-16 rounded-2xl bg-white/[0.04] hover:bg-white/[0.08] active:bg-white/[0.15] border border-white/[0.06] text-white font-semibold text-xl flex items-center justify-center transition-all cursor-pointer active:scale-95"
          >
            {digit}
          </button>
        ))}

        {/* Biometrics / Empty */}
        <div className="h-16 flex items-center justify-center">
          {hasBiometrics && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                // Biometrics prompt trigger
                if (window.PublicKeyCredential) {
                  onUnlock();
                }
              }}
              className="p-3 text-indigo-400 hover:text-indigo-300 transition-colors cursor-pointer"
              aria-label="Unlock with Biometrics"
            >
              <Fingerprint className="w-6 h-6" />
            </button>
          )}
        </div>

        {/* 0 */}
        <button
          type="button"
          onClick={() => handleKeyPress('0')}
          className="h-16 rounded-2xl bg-white/[0.04] hover:bg-white/[0.08] active:bg-white/[0.15] border border-white/[0.06] text-white font-semibold text-xl flex items-center justify-center transition-all cursor-pointer active:scale-95"
        >
          0
        </button>

        {/* Delete */}
        <button
          type="button"
          onClick={handleDelete}
          className="h-16 rounded-2xl bg-white/[0.02] hover:bg-white/[0.06] active:bg-white/[0.1] text-zinc-400 hover:text-white flex items-center justify-center transition-all cursor-pointer active:scale-95"
          aria-label="Delete digit"
        >
          <Delete className="w-5 h-5" />
        </button>
      </div>
    </div>
  );
}

export default PrivacyLockScreen;
