import { describe, expect, it } from 'vitest';
import { signupErrorKey } from './signup-errors';

describe('signupErrorKey', () => {
  it('explains a refused sign-up without an invite', () => {
    expect(signupErrorKey('Database error saving new user', false)).toBe('inviteOnlyError');
  });

  it('explains a refused sign-up with an expired or used invite', () => {
    expect(signupErrorKey('Database error saving new user', true)).toBe('inviteExpiredError');
  });

  it('recognises the trigger message itself', () => {
    expect(signupErrorKey('Sign-up is by invitation only', false)).toBe('inviteOnlyError');
  });

  it('leaves other errors to be shown as they are', () => {
    expect(signupErrorKey('User already registered', false)).toBeNull();
    expect(signupErrorKey(undefined, false)).toBeNull();
  });
});
