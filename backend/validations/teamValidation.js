const Joi = require("joi");

const createEmployeeSchema = Joi.object({
  name: Joi.string().trim().min(2).max(120).required(),
  email: Joi.string().trim().email({ tlds: { allow: false } }).required(),
  mobile: Joi.string().trim().min(7).max(20).required(),
  employeeId: Joi.string().trim().min(2).max(50).required(),
  password: Joi.string().min(8).max(128).required(),
  role: Joi.string().valid("ADMIN", "MEMBER", "VIEWER").default("MEMBER"),
});

module.exports = { createEmployeeSchema };
