const { recordAudit } = require("../services/auditService");
const bcrypt = require("bcryptjs");
const { prisma } = require("../config/postgres");
const { AppError } = require("../middleware/errorHandler");
const asyncHandler = require("../utils/asyncHandler");
const response = require("../utils/response");
const inviteService = require("../services/inviteService");
const { dispatchNotification } = require("../services/notificationService");
const { sendEmail, sendInviteEmail } = require("../utils/sendEmail");
const slugify = require("../utils/slugify");
const eventBus = require("../services/eventBus");

const listMembers = asyncHandler(async (req, res) => {
  const memberships = await prisma.orgMembership.findMany({
    where: {
      orgId: req.orgId,
    },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          mobile: true,
          isVerified: true,
          twoFactorEnabled: true,
          lastLoginAt: true,
          createdAt: true,
        },
      },
    },
    orderBy: {
      joinedAt: "asc",
    },
  });

const canSeePhone = ["OWNER", "ADMIN"].includes(req.orgRole);
  const members = memberships.map((membership) => ({
  ...membership.user,
  mobile: canSeePhone ? membership.user.mobile : undefined,
  employeeId: membership.employeeId,
  role: membership.role,
}));

  return response.success(res, members);
});

const updateMemberRole = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { role } = req.body;

  const allowed = ["OWNER", "ADMIN", "MEMBER", "VIEWER"];

  if (!allowed.includes(role)) {
    throw new AppError(`Role must be one of ${allowed.join(", ")}.`, 400);
  }

  if (Number(id) === req.user.id) {
    throw new AppError("You cannot change your own role.", 400);
  }

  const membership = await prisma.orgMembership.findUnique({
    where: {
      userId_orgId: {
        userId: Number(id),
        orgId: req.orgId,
      },
    },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
    },
  });

  if (!membership) {
    throw new AppError("Member not found.", 404);
  }

  // Prevent demoting the last organization owner.
  if (membership.role === "OWNER" && role !== "OWNER") {
    const otherOwners = await prisma.orgMembership.count({
      where: {
        orgId: req.orgId,
        role: "OWNER",
        userId: {
          not: membership.userId,
        },
      },
    });

    if (otherOwners === 0) {
      throw new AppError("Cannot demote the last owner.", 400);
    }
  }

  // Update only the organization membership role.
  await prisma.orgMembership.update({
    where: {
      userId_orgId: {
        userId: membership.userId,
        orgId: req.orgId,
      },
    },
    data: {
      role,
    },
  });

  await dispatchNotification({
    userId: membership.userId,
    orgId: req.orgId,
    type: "TEAM_ROLE_UPDATED",
    category: "team",
    message: `Your role has been updated to ${role}.`,
    link: "/app/settings/team",
  });

  return response.success(res, {
    message: "Role updated.",
  });
});

const removeMember = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const memberId = Number(id);

  if (!Number.isInteger(memberId) || memberId <= 0) {
    throw new AppError("Invalid member ID.", 400);
  }

  if (memberId === req.user.id) {
    throw new AppError("You cannot remove yourself.", 400);
  }

  const membership = await prisma.orgMembership.findUnique({
    where: {
      userId_orgId: {
        userId: memberId,
        orgId: req.orgId,
      },
    },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          organizationId: true,
        },
      },
    },
  });

  if (!membership) {
    throw new AppError("Member not found.", 404);
  }

  // Prevent removing the last organization owner.
  if (membership.role === "OWNER") {
    const otherOwners = await prisma.orgMembership.count({
      where: {
        orgId: req.orgId,
        role: "OWNER",
        userId: {
          not: memberId,
        },
      },
    });

    if (otherOwners === 0) {
      throw new AppError("Cannot remove the last owner.", 400);
    }
  }

  // Remove only this organization's membership.
  await prisma.$transaction(async (tx) => {
    await tx.orgMembership.delete({
      where: {
        userId_orgId: {
          userId: memberId,
          orgId: req.orgId,
        },
      },
    });

    // If this was the user's active organization, select another membership.
    if (membership.user.organizationId === req.orgId) {
      const nextMembership = await tx.orgMembership.findFirst({
        where: {
          userId: memberId,
        },
        orderBy: {
          joinedAt: "asc",
        },
        select: {
          orgId: true,
        },
      });

      await tx.user.update({
        where: {
          id: memberId,
        },
        data: {
          organizationId: nextMembership?.orgId ?? null,
        },
      });
    }
  });

  await dispatchNotification({
    userId: memberId,
    orgId: req.orgId,
    type: "TEAM_MEMBER_REMOVED",
    category: "team",
    message: "You have been removed from the organization.",
    link: "/app/dashboard",
  });

  return response.success(res, {
    message: "Member removed.",
  });
});

const listInvites = asyncHandler(async (req, res) => {
  const items = await inviteService.listInvites(req.orgId);

  return response.success(res, items);
});

// Admin creates an employee account directly (no invite email needed).
const createEmployee = asyncHandler(async (req, res) => {
  const { name, email, mobile, employeeId, password, role } = req.body;

  if (role === "ADMIN" && req.orgRole !== "OWNER") {
    throw new AppError("Only the owner can create another admin.", 403);
  }

  // Never touch an existing account: that would let one company take it over.
  if (await prisma.user.findUnique({ where: { email: email.toLowerCase() } })) {
    throw new AppError("An account with this email already exists. Send an invitation instead.", 409);
  }

  const taken =
    (await prisma.orgMembership.findFirst({ where: { orgId: req.orgId, employeeId } })) ||
    (await prisma.teamInvite.findFirst({
      where: { orgId: req.orgId, employeeId, acceptedAt: null, expiresAt: { gt: new Date() } },
    }));
  if (taken) {
    throw new AppError("This Employee ID is already assigned in your organization.", 409);
  }

  const user = await prisma.user.create({
    data: {
      name,
      email: email.toLowerCase(),
      mobile,
      password: await bcrypt.hash(password, 12),
      role: "MEMBER",
      isVerified: true,
      organizationId: req.orgId,
      orgMemberships: { create: { orgId: req.orgId, role, employeeId } },
    },
    select: { id: true, name: true, email: true, mobile: true },
  });

  await recordAudit({
    userId: req.user.id,
    orgId: req.orgId,
    action: "team.employee_create",
    entityType: "User",
    entityId: user.id,
  });

  return response.created(res, { ...user, employeeId, role });
});

const sendInvite = asyncHandler(async (req, res) => {
  const {
    email,
    employeeId,
    role = "MEMBER",
  } = req.body;

  if (!email || typeof email !== "string") {
    throw new AppError("Email is required.", 400);
  }

  const normalizedEmail = email.trim().toLowerCase();
  const normalizedEmployeeId = employeeId
    ? String(employeeId).trim()
    : null;

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  if (!emailRegex.test(normalizedEmail)) {
    throw new AppError("Please enter a valid email address.", 400);
  }

  if (
    normalizedEmployeeId !== null &&
    (normalizedEmployeeId.length < 2 ||
      normalizedEmployeeId.length > 50)
  ) {
    throw new AppError(
      "Employee ID must be between 2 and 50 characters.",
      400,
    );
  }

  const allowed = ["ADMIN", "MEMBER", "VIEWER"];

  if (!allowed.includes(role)) {
    throw new AppError(`Role must be one of ${allowed.join(", ")}.`, 400);
  }

  // Check whether the email already belongs to this organization.
  const existing = await prisma.user.findUnique({
    where: {
      email: normalizedEmail,
    },
  });

  if (existing) {
    const existingMembership = await prisma.orgMembership.findUnique({
      where: {
        userId_orgId: {
          userId: existing.id,
          orgId: req.orgId,
        },
      },
    });

    if (existingMembership) {
      throw new AppError(
        "That user is already a member of this organization.",
        409,
      );
    }
  }

  // Ensure Employee ID is unique within this organization.
  if (normalizedEmployeeId) {
    const existingEmployeeId = await prisma.orgMembership.findFirst({
      where: {
        orgId: req.orgId,
        employeeId: normalizedEmployeeId,
      },
    });

    if (existingEmployeeId) {
      throw new AppError(
        "This Employee ID is already assigned in your organization.",
        409,
      );
    }

    const pendingEmployeeId = await prisma.teamInvite.findFirst({
      where: {
        orgId: req.orgId,
        employeeId: normalizedEmployeeId,
        acceptedAt: null,
        email: { not: normalizedEmail },
        expiresAt: {
          gt: new Date(),
        },
      },
    });

    if (pendingEmployeeId) {
      throw new AppError(
        "An invitation with this Employee ID is already pending.",
        409,
      );
    }
  }

  // Replace previous pending invitations for this email.
  await prisma.teamInvite.deleteMany({
    where: {
      orgId: req.orgId,
      email: normalizedEmail,
      acceptedAt: null,
    },
  });

  const invite = await inviteService.createInvite({
    orgId: req.orgId,
    email: normalizedEmail,
    employeeId: normalizedEmployeeId,
    role,
    invitedById: req.user.id,
  });

  const org = await prisma.organization.findUnique({
    where: {
      id: req.orgId,
    },
  });

  const frontendUrl = (
    process.env.FRONTEND_URL || "http://localhost:5173"
  ).replace(/\/$/, "");

  const inviteUrl = `${frontendUrl}/invite/accept?token=${invite.token}`;

  const emailResult = await sendInviteEmail({
    to: invite.email,
    inviterName: req.user.name,
    orgName: org?.name || "your team",
    role,
    inviteUrl,
  });

  eventBus.publish(`org:${req.orgId}`, {
    event: "USER_INVITED",
    payload: {
      email: invite.email,
      role,
      employeeId: invite.employeeId,
    },
    at: new Date().toISOString(),
  });

  await dispatchNotification({
    userId: req.user.id,
    orgId: req.orgId,
    type: "TEAM_MEMBER_INVITED",
    category: "team",
    message: `Invitation sent to ${invite.email} for role ${role}.`,
    link: "/app/settings/team",
    metadata: {
      email: invite.email,
      role,
      employeeId: invite.employeeId,
    },
  });

  return response.created(res, {
    ...invite,
    inviteUrl: emailResult.skipped ? inviteUrl : undefined,
    emailSkipped: emailResult.skipped,
  });
});

const revokeInvite = asyncHandler(async (req, res) => {
  await inviteService.revokeInvite(req.orgId, req.params.id);

  return response.success(res, {
    message: "Invite revoked.",
  });
});

const acceptInvite = asyncHandler(async (req, res) => {
  const { token } = req.body;

  const invite = await inviteService.acceptInvite({
    token,
    userId: req.user.id,
  });

  eventBus.publish(`org:${invite.orgId}`, {
    event: "USER_JOINED",
    payload: {
      userId: req.user.id,
      email: req.user.email,
      name: req.user.name,
      role: invite.role,
    },
    at: new Date().toISOString(),
  });

  if (invite.invitedById) {
    await dispatchNotification({
      userId: invite.invitedById,
      orgId: invite.orgId,
      type: "TEAM_MEMBER_ADDED",
      category: "team",
      message: `${req.user.name || req.user.email} has accepted your team invite.`,
      link: "/app/settings/team",
    });
  }

  return response.success(res, {
    message: "Invite accepted.",
    orgId: invite.orgId,
  });
});

const previewInvite = asyncHandler(async (req, res) => {
  const invite = await inviteService.getInvite(req.params.token);

  const org = await prisma.organization.findUnique({
    where: {
      id: invite.orgId,
    },
  });

  return response.success(res, {
    email: invite.email,
    role: invite.role,
    orgName: org?.name,
    orgSlug: org?.slug,
    expiresAt: invite.expiresAt,
    invitedBy: invite.invitedById,
  });
});

const updateOrg = asyncHandler(async (req, res) => {
  const allowed = [
    "name",
    "website",
    "description",
    "region",
    "type",
    "contactName",
    "contactEmail",
    "logo",
  ];

  const data = {};

  for (const key of allowed) {
    if (req.body[key] !== undefined) {
      data[key] = req.body[key];
    }
  }

  if (data.name !== undefined) {
    data.name = String(data.name).trim();

    if (!data.name) {
      throw new AppError("Workspace name is required.", 400);
    }
  }

  if (data.name) {
    data.slug = `${slugify(data.name)}-${req.orgId}`;
  }

  if (data.website !== undefined) {
    data.website = String(data.website).trim();

    if (data.website) {
      try {
        const parsedUrl = new URL(data.website);

        if (!["http:", "https:"].includes(parsedUrl.protocol)) {
          throw new Error("Invalid protocol");
        }

        if (!parsedUrl.hostname.includes(".")) {
          throw new Error("Invalid hostname");
        }
      } catch {
        throw new AppError("Please enter a valid website URL.", 400);
      }
    }
  }
  if (data.description !== undefined) {
    data.description = String(data.description).trim();

    if (data.description.length > 500) {
      throw new AppError(
        "Workspace description must not exceed 500 characters.",
        400,
      );
    }
  }
  const org = await prisma.organization.update({
    where: {
      id: req.orgId,
    },
    data,
  });

  return response.success(res, org);
});

const getOrg = asyncHandler(async (req, res) => {
  const org = await prisma.organization.findUnique({
    where: {
      id: req.orgId,
    },
  });

  return response.success(res, org);
});

module.exports = {
  createEmployee,
  listMembers,
  updateMemberRole,
  removeMember,
  listInvites,
  sendInvite,
  revokeInvite,
  acceptInvite,
  previewInvite,
  updateOrg,
  getOrg,
};
