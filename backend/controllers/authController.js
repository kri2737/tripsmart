const User = require('../models/User');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const env = require('../config/env');

const BCRYPT_COST = 12;
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser-not-a-real-password', BCRYPT_COST);

function signToken(userId) {
  return jwt.sign({ userId }, env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '7d' });
}

exports.register = async (req, res) => {
  try {
    const { name, email, password } = req.body;
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({ message: 'Unable to register with this email' });
    }
    const hashedPassword = await bcrypt.hash(password, BCRYPT_COST);
    const user = await User.create({ name, email, password: hashedPassword });
    return res.status(201).json({
      token: signToken(user._id),
      userId: user._id,
      name: user.name,
      message: 'Registration successful'
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ message: 'Unable to register with this email' });
    }
    console.error('REGISTER ERROR:', error);
    return res.status(500).json({ message: 'Internal server error' });
  }
};

exports.login = async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email });
    const isMatch = await bcrypt.compare(password, user ? user.password : DUMMY_HASH);
    if (!user || !isMatch) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }
    return res.status(200).json({
      token: signToken(user._id),
      userId: user._id,
      name: user.name,
      message: 'Login successful'
    });
  } catch (error) {
    console.error('LOGIN ERROR:', error);
    return res.status(500).json({ message: 'Internal server error' });
  }
};