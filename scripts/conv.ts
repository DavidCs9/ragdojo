import RAPIER from '@dimforge/rapier2d-deterministic-compat';
await RAPIER.init();
for (const [prot, target] of [[0, 0.5], [0.4, 0.5], [0.4, -0.2]]) {
const w = new RAPIER.World({ x: 0, y: 0 });
const a = w.createRigidBody(RAPIER.RigidBodyDesc.fixed().setRotation(prot));
w.createCollider(RAPIER.ColliderDesc.ball(0.1), a);
const b = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, -0.5));
w.createCollider(RAPIER.ColliderDesc.capsule(0.2, 0.05).setMass(2), b);
const j = w.createImpulseJoint(RAPIER.JointData.revolute({ x: 0, y: 0 }, { x: 0, y: 0.5 }), a, b, true) as RAPIER.RevoluteImpulseJoint;
j.configureMotorModel(RAPIER.MotorModel.ForceBased);
j.configureMotorPosition(target, 500, 20); j.setMotorMaxForce(1000);
for (let i = 0; i < 600; i++) w.step();
console.log('parent', prot, 'target', target, '=> child rot', b.rotation().toFixed(3), 'diff', (b.rotation() - prot).toFixed(3));
}
