export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'ensure res.status() is returned or followed by a return',
    },
    messages: {
      unreturnedStatus: '`res.status(...)` should be returned or followed by a return statement.',
    },
  },
  create(context) {
    return {
      ExpressionStatement(node) {
        const expr = node.expression;

        if (
          expr?.type === 'CallExpression' &&
          expr.callee.type === 'MemberExpression' &&
          expr.callee.object.name === 'res' &&
          expr.callee.property.name === 'status'
        ) {
          const parent = node.parent;
          const isDirectReturn = parent.type === 'ReturnStatement';

          const isFollowedByReturn =
            parent.type === 'BlockStatement' &&
            parent.body.some((s, i, arr) => s === node && arr[i + 1]?.type === 'ReturnStatement');

          if (!isDirectReturn && !isFollowedByReturn) {
            context.report({
              node,
              messageId: 'unreturnedStatus',
            });
          }
        }
      },
    };
  },
};
