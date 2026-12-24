// The objects that show what is set up on a mesh to deform it (#193), in the
// mesh's own coordinates: the cage, the vertices that are held and pulled, and
// the pull of a Kelvinlet. There can be a ball on every vertex of a large mesh,
// so all balls of a part are one object.
import * as THREE from "three";
import type { Vec3Tuple } from "../ux/ffd-lattice";

export interface Ball {
  readonly at: Readonly<Vec3Tuple>;
  readonly radius: number;
  readonly color: THREE.ColorRepresentation;
}

export interface MarkerShape {
  /** Two points for each line, end to end. */
  readonly lines: Float32Array;
  readonly balls: readonly Ball[];
}

/** From here on a ball has only a few faces. */
const MANY = 4000;

/** Lines, and balls on them. */
export class Markers {
  readonly object = new THREE.Group();
  readonly #lines: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  #balls: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  /** What the last shape was made of. */
  #made: readonly unknown[] | null = null;

  constructor(
    line: THREE.LineBasicMaterialParameters,
    private readonly order: number,
  ) {
    this.#lines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial(line));
    this.#lines.renderOrder = order;
    this.#lines.frustumCulled = false;
    this.#balls = this.#ballsFor(0);
    this.object.add(this.#lines, this.#balls);
  }

  /** Shows a shape. It is only made when something that it is made `of` is not what it was. */
  show(of: readonly unknown[], make: () => MarkerShape): void {
    if (this.#made?.every((value, k) => value === of[k])) {
      return;
    }
    this.#made = of;
    const { lines, balls } = make();
    this.#showLines(lines);
    this.#showBalls(balls);
  }

  dispose(): void {
    this.#lines.geometry.dispose();
    this.#lines.material.dispose();
    this.#disposeBalls();
  }

  #showLines(points: Float32Array): void {
    const { geometry } = this.#lines;
    const now = geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
    if (now?.array.length === points.length) {
      now.copyArray(points);
      now.needsUpdate = true;
    } else {
      geometry.dispose();
      geometry.setAttribute("position", new THREE.BufferAttribute(points, 3));
    }
    this.#lines.visible = points.length > 0;
  }

  #showBalls(balls: readonly Ball[]): void {
    if (this.#balls.count !== balls.length) {
      this.#balls.removeFromParent();
      this.#disposeBalls();
      this.#balls = this.#ballsFor(balls.length);
      this.object.add(this.#balls);
    }
    const stance = new THREE.Matrix4();
    const color = new THREE.Color();
    for (const [k, ball] of balls.entries()) {
      stance.makeScale(ball.radius, ball.radius, ball.radius).setPosition(...ball.at);
      this.#balls.setMatrixAt(k, stance);
      this.#balls.setColorAt(k, color.set(ball.color));
    }
    this.#balls.instanceMatrix.needsUpdate = true;
    if (this.#balls.instanceColor !== null) {
      this.#balls.instanceColor.needsUpdate = true;
    }
    this.#balls.visible = balls.length > 0;
  }

  #ballsFor(count: number) {
    const shape = count > MANY ? new THREE.OctahedronGeometry(1) : new THREE.SphereGeometry(1, 14, 12);
    const balls = new THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>(
      shape,
      new THREE.MeshBasicMaterial(),
      count,
    );
    balls.renderOrder = this.order + 1;
    balls.frustumCulled = false;
    return balls;
  }

  #disposeBalls(): void {
    this.#balls.geometry.dispose();
    this.#balls.material.dispose();
    this.#balls.dispose();
  }
}
