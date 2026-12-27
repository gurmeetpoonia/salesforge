const crypto = require("crypto");
const { prisma } = require("../config/postgres");
const { AppError } = require("../middleware/errorHandler");

const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const createInvite = async ({
  orgId,
  email,
  employeeId,
  role,
  invitedById,
}) => {
  const normalizedEmployeeId = employeeId?.trim() || null;

  if (normalizedEmployeeId) {
    const existing = await prisma.orgMembership.findFirst({
      where: { orgId, employeeId: normalizedEmployeeId },
    });

    if (existing) {
      throw new AppError("Employee ID already exists in this company.", 409);
    }

    const pending = await prisma.teamInvite.findFirst({
      where: {
        orgId,
        employeeId: normalizedEmployeeId,
        acceptedAt: null,
        expiresAt: { gt: new Date() },
      },
    });

    if (pending) {
      throw new AppError("Employee ID is already assigned to a pending invitation.", 409);
    }
  }

  const token = crypto.randomBytes(24).toString("hex");
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);

  return prisma.teamInvite.create({
    data: {
      orgId,
      email: email.toLowerCase().trim(),
      employeeId: normalizedEmployeeId,
      role,
      token,
      invitedById,
      expiresAt,
    },
  });
};

const getInvite = async (token) => {
  const invite = await prisma.teamInvite.findUnique({ where: { token } });

  if (!invite) throw new AppError("Invite not found.", 404);
  if (invite.acceptedAt) throw new AppError("Invite already accepted.", 410);
  if (invite.expiresAt < new Date()) {
    throw new AppError("Invite has expired.", 410);
  }

  return invite;
};

const acceptInvite = async ({ token, userId }) => {
  return prisma.$transaction(async (tx) => {
    const invite = await tx.teamInvite.findUnique({
      where: { token },
    });

    if (!invite) throw new AppError("Invite not found.", 404);
    if (invite.acceptedAt) {
      throw new AppError("Invite already accepted.", 410);
    }
    if (invite.expiresAt <= new Date()) {
      throw new AppError("Invite has expired.", 410);
    }

    const user = await tx.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        organizationId: true,
      },
    });

    if (!user) throw new AppError("User not found.", 404);

    if (user.email.toLowerCase() !== invite.email.toLowerCase()) {
      throw new AppError(
        "This invitation was sent to a different email address.",
        403,
      );
    }

    const claimed = await tx.teamInvite.updateMany({
      where: {
        id: invite.id,
        acceptedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { acceptedAt: new Date() },
    });

    if (claimed.count !== 1) {
      throw new AppError(
        "This invitation has already been accepted or expired.",
        410,
      );
    }

    if (invite.employeeId) {
      const duplicate = await tx.orgMembership.findFirst({
        where: {
          orgId: invite.orgId,
          employeeId: invite.employeeId,
          NOT: { userId },
        },
      });

      if (duplicate) {
        throw new AppError(
          "Employee ID already belongs to another employee in this company.",
          409,
        );
      }
    }

    await tx.orgMembership.upsert({
      where: {
        userId_orgId: {
          userId,
          orgId: invite.orgId,
        },
      },
      create: {
        userId,
        orgId: invite.orgId,
        employeeId: invite.employeeId,
        role: invite.role,
      },
      update: {
        employeeId: invite.employeeId,
        role: invite.role,
      },
    });

    if (!user.organizationId) {
      await tx.user.update({
        where: { id: userId },
        data: { organizationId: invite.orgId },
      });
    }

    return invite;
  });
};

const listInvites = async (orgId) => {
  return prisma.teamInvite.findMany({
    where: {
      orgId,
      acceptedAt: null,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: "desc" },
    include: {
      invitedBy: {
        select: { id: true, name: true, email: true },
      },
    },
  });
};

const revokeInvite = async (orgId, id) => {
  const result = await prisma.teamInvite.deleteMany({
    where: {
      id: Number(id),
      orgId,
      acceptedAt: null,
    },
  });

  if (result.count === 0) {
    throw new AppError("Invite not found.", 404);
  }
};

module.exports = {
  createInvite,
  getInvite,
  acceptInvite,
  listInvites,
  revokeInvite,
};