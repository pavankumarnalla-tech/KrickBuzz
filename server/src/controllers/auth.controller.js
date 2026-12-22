import { asyncHandler } from '../utils/asyncHandler.js';
import { loginUser, signupUser } from '../services/auth.service.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const signup = asyncHandler(async (req, res) => {
  const { name, email, password } = req.body ?? {};

  if (typeof name !== 'string' || name.trim().length < 2) {
    return res.status(400).json({
      error: 'Validation Error',
      message: 'Name is required and must be at least 2 characters.',
    });
  }

  if (typeof email !== 'string' || !EMAIL_REGEX.test(email.trim())) {
    return res.status(400).json({
      error: 'Validation Error',
      message: 'Please provide a valid email address.',
    });
  }

  if (typeof password !== 'string' || password.length < 8) {
    return res.status(400).json({
      error: 'Validation Error',
      message: 'Password must be at least 8 characters long.',
    });
  }

  const user = await signupUser({ name, email, password });

  return res.status(201).json({
    message: 'Account created successfully.',
    user,
  });
});

export const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body ?? {};

  if (typeof email !== 'string' || !EMAIL_REGEX.test(email.trim())) {
    return res.status(400).json({
      error: 'Validation Error',
      message: 'Please provide a valid email address.',
    });
  }

  if (typeof password !== 'string' || password.length === 0) {
    return res.status(400).json({
      error: 'Validation Error',
      message: 'Password is required.',
    });
  }

  const result = await loginUser({ email, password });

  return res.status(200).json(result);
});

export const getCurrentUser = (req, res) => {
  return res.status(200).json({ user: req.user });
};
