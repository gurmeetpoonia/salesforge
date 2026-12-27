const { prisma } = require("../config/postgres");

// Ensures the authenticated user belongs to the active organization.
const tenantScope = async (req, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
    }

    if (!req.user.organizationId) {
      return res.status(403).json({
        success: false,
        message: "You must belong to an organization to access this resource.",
      });
    }

    const membership = await prisma.orgMembership.findUnique({
      where: {
        userId_orgId: {
          userId: req.user.id,
          orgId: req.user.organizationId,
        },
      },
      select: {
        role: true,
        orgId: true,
      },
    });

    if (!membership) {
      return res.status(403).json({
        success: false,
        message: "You are not a member of this organization.",
      });
    }

    req.orgId = membership.orgId;
    req.orgRole = membership.role;

    next();
  } catch (error) {
    next(error);
  }
};

module.exports = tenantScope;