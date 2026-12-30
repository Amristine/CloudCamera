import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { supabase, isSupabaseConfigured } from '../lib/supabase';

export function AuthScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSignUp, setIsSignUp] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!supabase || !email.trim() || !password) return;

    try {
      setIsSubmitting(true);
      setMessage(null);
      setError(null);

      if (isSignUp) {
        const { data, error: authError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
        });
        if (authError) throw authError;

        if (!data.session) {
          setMessage('Account created. Check your email to confirm your account, then sign in.');
        } else {
          setMessage('Account created successfully.');
        }
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (authError) throw authError;
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Authentication failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.logo}>
        <Text style={styles.logoText}>C</Text>
      </View>
      <Text style={styles.brand}>Cloudora</Text>
      <Text style={styles.tagline}>Capture without limits.</Text>

      {!isSupabaseConfigured ? (
        <View style={styles.notice}>
          <Text style={styles.noticeTitle}>Cloud setup required</Text>
          <Text style={styles.noticeText}>
            Add EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY to your app .env file, then rebuild the development app.
          </Text>
        </View>
      ) : (
        <View style={styles.form}>
          <Text style={styles.heading}>{isSignUp ? 'Create your account' : 'Welcome back'}</Text>
          <TextInput
            value={email}
            onChangeText={setEmail}
            placeholder="Email address"
            placeholderTextColor="#778292"
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            style={styles.input}
          />
          <TextInput
            value={password}
            onChangeText={setPassword}
            placeholder="Password"
            placeholderTextColor="#778292"
            secureTextEntry
            autoCapitalize="none"
            style={styles.input}
          />
          {message ? <Text style={styles.message}>{message}</Text> : null}
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Pressable
            onPress={submit}
            disabled={isSubmitting || !email.trim() || password.length < 6}
            style={({ pressed }) => [
              styles.primaryButton,
              pressed && styles.pressed,
              (isSubmitting || !email.trim() || password.length < 6) && styles.disabled,
            ]}
          >
            {isSubmitting ? (
              <ActivityIndicator color="#06281B" />
            ) : (
              <Text style={styles.primaryButtonText}>
                {isSignUp ? 'Create account' : 'Sign in'}
              </Text>
            )}
          </Pressable>
          <Pressable
            onPress={() => {
              setIsSignUp((value) => !value);
              setMessage(null);
              setError(null);
            }}
            style={styles.switchButton}
          >
            <Text style={styles.switchText}>
              {isSignUp ? 'Already have an account? Sign in' : 'New to Cloudora? Create an account'}
            </Text>
          </Pressable>
        </View>
      )}

      <Text style={styles.footer}>Your recordings are private to your account.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#080A0F',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  logo: {
    width: 62,
    height: 62,
    borderRadius: 20,
    backgroundColor: '#A7F3D0',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  logoText: {
    color: '#06281B',
    fontSize: 32,
    fontWeight: '900',
  },
  brand: {
    color: '#FFFFFF',
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -1,
  },
  tagline: {
    color: '#A7F3D0',
    fontSize: 14,
    marginTop: 5,
    marginBottom: 36,
  },
  form: {
    width: '100%',
    gap: 13,
  },
  heading: {
    color: '#FFFFFF',
    fontSize: 19,
    fontWeight: '700',
    marginBottom: 5,
  },
  input: {
    minHeight: 52,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: '#303744',
    backgroundColor: '#121720',
    paddingHorizontal: 15,
    color: '#FFFFFF',
    fontSize: 14,
  },
  primaryButton: {
    minHeight: 52,
    borderRadius: 13,
    backgroundColor: '#A7F3D0',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  primaryButtonText: {
    color: '#06281B',
    fontSize: 14,
    fontWeight: '800',
  },
  switchButton: {
    paddingVertical: 12,
    alignItems: 'center',
  },
  switchText: {
    color: '#A7F3D0',
    fontSize: 12,
    fontWeight: '600',
  },
  notice: {
    width: '100%',
    padding: 17,
    borderRadius: 14,
    backgroundColor: '#151D27',
    borderWidth: 1,
    borderColor: '#344253',
    gap: 8,
  },
  noticeTitle: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
  noticeText: {
    color: '#A8B0BC',
    fontSize: 12,
    lineHeight: 19,
  },
  message: {
    color: '#A7F3D0',
    fontSize: 12,
    lineHeight: 18,
  },
  error: {
    color: '#FCA5A5',
    fontSize: 12,
    lineHeight: 18,
  },
  footer: {
    color: '#6E7886',
    fontSize: 11,
    marginTop: 36,
  },
  pressed: {
    opacity: 0.8,
  },
  disabled: {
    opacity: 0.5,
  },
});
