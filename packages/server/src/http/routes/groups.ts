import {
  addMember,
  assertAdminOfGroup,
  createGroup,
  deleteGroup,
  getGroup,
  leaveGroup,
  listGroups,
  listMembers,
  removeMember,
  renameGroup,
  setMemberRole,
} from '../../services/groups';
import { listOwners, lookupUser } from '../../services/owners';
import { sendInviteMail } from '../../services/mail';
import { notifyGroupInvite } from '../../services/notifications';
import {
  createGroupInvite,
  joinWithInvite,
  listGroupInvites,
  revokeInvite,
  type InviteDto,
} from '../../services/users';
import type { AppDeps } from '../../context';
import { json, lookupErrors, noContent, route, security, writeErrors, type App } from '../helpers';
import { CapabilitiesSchema, Instant, OwnerTypeSchema, Uuid, z } from '../schemas';

const AssignableRole = z.enum(['editor', 'viewer']);
const GroupRoleSchema = z.enum(['admin', 'editor', 'viewer']);

const GroupSchema = z
  .object({
    id: Uuid,
    name: z.string(),
    role: GroupRoleSchema.openapi({ description: 'Your role in the group' }),
    createdBy: z.string(),
    createdAt: Instant,
    updatedAt: Instant,
  })
  .openapi('Group');

const MemberSchema = z
  .object({
    userId: z.string(),
    username: z.string().nullable(),
    name: z.string(),
    role: GroupRoleSchema,
  })
  .openapi('GroupMember');

const GroupInviteSchema = z
  .object({
    id: Uuid,
    email: z.string().nullable(),
    role: AssignableRole.nullable(),
    expiresAt: Instant,
    usedAt: Instant.nullable(),
    createdAt: Instant,
  })
  .openapi('GroupInvite');

const CreatedGroupInviteSchema = GroupInviteSchema.extend({
  token: z.string().openapi({ description: 'Shown once; share the url with the invitee' }),
  url: z.string(),
  emailed: z.boolean().openapi({ description: 'True when the link was sent to the invite email' }),
}).openapi('CreatedGroupInvite');

const OwnerSchema = z
  .object({
    ownerType: OwnerTypeSchema,
    ownerId: z.string(),
    name: z.string(),
    relation: z.enum(['self', 'member', 'shared']),
    role: GroupRoleSchema.nullable(),
    capabilities: CapabilitiesSchema,
  })
  .openapi('Owner');

const UserRefSchema = z
  .object({ id: z.string(), username: z.string().nullable(), name: z.string() })
  .openapi('UserRef');

const GroupIdParam = z.object({ id: Uuid });
const iso = (d: Date) => d.toISOString();

const serializeGroup = (g: Awaited<ReturnType<typeof getGroup>>) => ({
  ...g,
  createdAt: iso(g.createdAt),
  updatedAt: iso(g.updatedAt),
});

const serializeInvite = (i: InviteDto) => ({
  id: i.id,
  email: i.email,
  role: i.role,
  expiresAt: iso(i.expiresAt),
  usedAt: i.usedAt ? iso(i.usedAt) : null,
  createdAt: iso(i.createdAt),
});

export function registerGroups(app: App, deps: AppDeps): void {
  const tags = ['Groups'];

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/groups',
      tags,
      security,
      summary: 'Groups you belong to',
      responses: { 200: json(z.array(GroupSchema), 'Your groups'), ...lookupErrors },
    }),
    async (c) => c.json((await listGroups(deps, c.get('actor'))).map(serializeGroup), 200),
  );

  app.openapi(
    route({
      method: 'post',
      path: '/api/v1/groups',
      tags,
      security,
      summary: 'Create a group; you become its single administrator',
      request: {
        body: {
          required: true,
          content: {
            'application/json': { schema: z.object({ name: z.string().min(1).max(100) }) },
          },
        },
      },
      responses: { 201: json(GroupSchema, 'The new group'), ...writeErrors },
    }),
    async (c) =>
      c.json(serializeGroup(await createGroup(deps, c.get('actor'), c.req.valid('json'))), 201),
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/groups/{id}',
      tags,
      security,
      request: { params: GroupIdParam },
      responses: { 200: json(GroupSchema, 'The group'), ...lookupErrors },
    }),
    async (c) =>
      c.json(serializeGroup(await getGroup(deps, c.get('actor'), c.req.valid('param').id)), 200),
  );

  app.openapi(
    route({
      method: 'put',
      path: '/api/v1/groups/{id}',
      tags,
      security,
      summary: 'Rename the group (administrator)',
      request: {
        params: GroupIdParam,
        body: {
          required: true,
          content: {
            'application/json': { schema: z.object({ name: z.string().min(1).max(100) }) },
          },
        },
      },
      responses: { 200: json(GroupSchema, 'The group'), ...writeErrors },
    }),
    async (c) =>
      c.json(
        serializeGroup(
          await renameGroup(deps, c.get('actor'), c.req.valid('param').id, c.req.valid('json')),
        ),
        200,
      ),
  );

  app.openapi(
    route({
      method: 'delete',
      path: '/api/v1/groups/{id}',
      tags,
      security,
      summary: 'Delete the group and all its accounts, transactions, categories and budget',
      description: 'Administrator only. There is no undo.',
      request: { params: GroupIdParam },
      responses: { 204: noContent, ...writeErrors },
    }),
    async (c) => {
      await deleteGroup(deps, c.get('actor'), c.req.valid('param').id);
      return c.body(null, 204);
    },
  );

  app.openapi(
    route({
      method: 'post',
      path: '/api/v1/groups/{id}/leave',
      tags,
      security,
      summary: 'Leave a group',
      description: 'The administrator cannot leave; delete the group instead.',
      request: { params: GroupIdParam },
      responses: { 204: noContent, ...writeErrors },
    }),
    async (c) => {
      await leaveGroup(deps, c.get('actor'), c.req.valid('param').id);
      return c.body(null, 204);
    },
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/groups/{id}/members',
      tags,
      security,
      request: { params: GroupIdParam },
      responses: { 200: json(z.array(MemberSchema), 'Members'), ...lookupErrors },
    }),
    async (c) => c.json(await listMembers(deps, c.get('actor'), c.req.valid('param').id), 200),
  );

  app.openapi(
    route({
      method: 'post',
      path: '/api/v1/groups/{id}/members',
      tags,
      security,
      summary: 'Add an existing user (administrator)',
      request: {
        params: GroupIdParam,
        body: {
          required: true,
          content: {
            'application/json': { schema: z.object({ userId: z.string(), role: AssignableRole }) },
          },
        },
      },
      responses: { 200: json(z.array(MemberSchema), 'Members'), ...writeErrors },
    }),
    async (c) => {
      const { userId, role } = c.req.valid('json');
      return c.json(
        await addMember(deps, c.get('actor'), c.req.valid('param').id, userId, role),
        200,
      );
    },
  );

  const memberParams = z.object({ id: Uuid, userId: z.string() });

  app.openapi(
    route({
      method: 'put',
      path: '/api/v1/groups/{id}/members/{userId}',
      tags,
      security,
      summary: 'Change a member role (administrator)',
      request: {
        params: memberParams,
        body: {
          required: true,
          content: { 'application/json': { schema: z.object({ role: AssignableRole }) } },
        },
      },
      responses: { 200: json(z.array(MemberSchema), 'Members'), ...writeErrors },
    }),
    async (c) => {
      const { id, userId } = c.req.valid('param');
      return c.json(
        await setMemberRole(deps, c.get('actor'), id, userId, c.req.valid('json').role),
        200,
      );
    },
  );

  app.openapi(
    route({
      method: 'delete',
      path: '/api/v1/groups/{id}/members/{userId}',
      tags,
      security,
      summary: 'Remove a member (administrator)',
      request: { params: memberParams },
      responses: { 204: noContent, ...writeErrors },
    }),
    async (c) => {
      const { id, userId } = c.req.valid('param');
      await removeMember(deps, c.get('actor'), id, userId);
      return c.body(null, 204);
    },
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/groups/{id}/invites',
      tags,
      security,
      summary: 'Invites of the group (administrator)',
      request: { params: GroupIdParam },
      responses: { 200: json(z.array(GroupInviteSchema), 'Invites'), ...lookupErrors },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      assertAdminOfGroup(c.get('actor'), id);
      return c.json((await listGroupInvites(deps, id)).map(serializeInvite), 200);
    },
  );

  app.openapi(
    route({
      method: 'post',
      path: '/api/v1/groups/{id}/invites',
      tags,
      security,
      summary: 'Invite someone to the group (administrator)',
      description:
        'One-time link. With `email` only that address can claim it. A logged-in user joins the group; otherwise the invitee creates an account (unless disabled by the instance).',
      request: {
        params: GroupIdParam,
        body: {
          required: true,
          content: {
            'application/json': {
              schema: z.object({
                role: AssignableRole,
                email: z.email().optional(),
                expiresInHours: z
                  .number()
                  .int()
                  .min(1)
                  .max(24 * 30)
                  .optional(),
              }),
            },
          },
        },
      },
      responses: { 201: json(CreatedGroupInviteSchema, 'The new invite'), ...writeErrors },
    }),
    async (c) => {
      const actor = c.get('actor');
      const { id } = c.req.valid('param');
      assertAdminOfGroup(actor, id);
      const { role, ...rest } = c.req.valid('json');
      const created = await createGroupInvite(deps, actor.userId, { id, role }, rest);
      const emailed = await sendInviteMail(deps, {
        to: created.invite.email,
        url: created.url,
        expiresAt: created.invite.expiresAt,
        invitedBy: actor.userId,
        groupId: id,
      });
      await notifyGroupInvite(deps, {
        email: created.invite.email,
        inviterId: actor.userId,
        groupId: id,
        url: created.url,
      });
      return c.json(
        { ...serializeInvite(created.invite), token: created.token, url: created.url, emailed },
        201,
      );
    },
  );

  app.openapi(
    route({
      method: 'delete',
      path: '/api/v1/groups/{id}/invites/{inviteId}',
      tags,
      security,
      summary: 'Revoke an unused invite (administrator)',
      request: { params: z.object({ id: Uuid, inviteId: Uuid }) },
      responses: { 204: noContent, ...lookupErrors },
    }),
    async (c) => {
      const { id, inviteId } = c.req.valid('param');
      assertAdminOfGroup(c.get('actor'), id);
      await revokeInvite(deps, inviteId, id);
      return c.body(null, 204);
    },
  );

  app.openapi(
    route({
      method: 'post',
      path: '/api/v1/join/{token}',
      tags,
      security,
      summary: 'Join a group with an invite link while logged in',
      request: { params: z.object({ token: z.string().min(10).max(200) }) },
      responses: {
        200: json(z.object({ groupId: Uuid, role: GroupRoleSchema }), 'Joined'),
        ...lookupErrors,
      },
    }),
    async (c) =>
      c.json(await joinWithInvite(deps, c.get('actor'), c.req.valid('param').token), 200),
  );

  app.openapi(
    route({
      method: 'get',
      path: '/api/v1/owners',
      tags: ['Owners'],
      security,
      summary: 'Everyone whose data you can see: yourself, your groups, users who shared with you',
      responses: { 200: json(z.array(OwnerSchema), 'Owners'), ...lookupErrors },
    }),
    async (c) => c.json(await listOwners(deps, c.get('actor')), 200),
  );

  app.openapi(
    route({
      method: 'post',
      path: '/api/v1/users/lookup',
      tags: ['Owners'],
      security,
      summary: 'Find a user by exact username or email',
      request: {
        body: {
          required: true,
          content: {
            'application/json': { schema: z.object({ query: z.string().min(1).max(320) }) },
          },
        },
      },
      responses: { 200: json(UserRefSchema, 'The user'), ...writeErrors },
    }),
    async (c) => c.json(await lookupUser(deps, c.req.valid('json').query), 200),
  );
}
